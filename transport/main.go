package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/dynamicpb"
)

type config struct {
	Target, Method, Schema, Imports, First string
	CA                                     string
	Secure, List                           bool
	Timeout                                int
	Metadata                               [][2]string
}
type event map[string]any

var output = json.NewEncoder(os.Stdout)
var lock sync.Mutex
var ended bool

func emit(data event) {
	lock.Lock()
	defer lock.Unlock()
	if ended {
		return
	}
	if data["type"] == "end" {
		ended = true
	}
	if output.Encode(data) != nil {
		os.Exit(1)
	}
}

func printable(md metadata.MD) metadata.MD {
	result := md.Copy()
	for key, entries := range result {
		if strings.HasSuffix(key, "-bin") {
			for i, v := range entries {
				entries[i] = base64.StdEncoding.EncodeToString([]byte(v))
			}
		}
	}
	return result
}

var keyPattern = regexp.MustCompile("^[a-z0-9_.-]+$")

func outgoing(ctx context.Context, entries [][2]string) (context.Context, error) {
	md := metadata.MD{}
	for _, pair := range entries {
		name, value := pair[0], pair[1]
		if !keyPattern.MatchString(name) || strings.HasPrefix(name, "grpc-") || name == "te" || name == "content-type" || name == "user-agent" {
			return nil, errors.New("Invalid metadata name")
		}
		if strings.HasSuffix(name, "-bin") {
			data, err := base64.StdEncoding.DecodeString(value)
			if err != nil {
				return nil, errors.New("Invalid base64 metadata")
			}
			value = string(data)
		} else if strings.IndexFunc(value, func(r rune) bool { return r < 32 || r > 126 }) >= 0 {
			return nil, errors.New("Expected ASCII metadata")
		}
		md.Append(name, value)
	}
	return metadata.NewOutgoingContext(ctx, md), nil
}

func open(c config) (*grpc.ClientConn, error) {
	host, port, err := net.SplitHostPort(c.Target)
	if err != nil || host == "" || port == "" || strings.ContainsAny(host, "/?#@%") {
		return nil, errors.New("Invalid gRPC endpoint")
	}
	var creds credentials.TransportCredentials = insecure.NewCredentials()
	if c.Secure {
		config := &tls.Config{MinVersion: tls.VersionTLS12}
		if c.CA != "" {
			config.RootCAs = x509.NewCertPool()
			if !config.RootCAs.AppendCertsFromPEM([]byte(c.CA)) {
				return nil, errors.New("Invalid gRPC CA bundle")
			}
		}
		creds = credentials.NewTLS(config)
	}
	return grpc.NewClient("passthrough:///"+c.Target, grpc.WithTransportCredentials(creds),
		grpc.WithDisableRetry(), grpc.WithDisableServiceConfig(), grpc.WithNoProxy(),
		grpc.WithDefaultCallOptions(grpc.MaxCallRecvMsgSize(4<<20), grpc.MaxCallSendMsgSize(1<<20)))
}

func invoke(ctx context.Context, conn *grpc.ClientConn, files *protoregistry.Files, c config, input *bufio.Scanner, trailers *metadata.MD) error {
	name := protoreflect.FullName(strings.ReplaceAll(strings.TrimPrefix(c.Method, "/"), "/", "."))
	desc, err := files.FindDescriptorByName(name)
	method, ok := desc.(protoreflect.MethodDescriptor)
	if err != nil || !ok || c.Method != "/"+string(method.Parent().FullName())+"/"+string(method.Name()) {
		return errors.New("Method not found in schema")
	}
	types := dynamicpb.NewTypes(files)
	decode := func(body string) (*dynamicpb.Message, error) {
		msg := dynamicpb.NewMessage(method.Input())
		if err := (protojson.UnmarshalOptions{Resolver: types}).Unmarshal([]byte(body), msg); err != nil {
			return nil, errors.New("Message does not match the protobuf schema")
		}
		return msg, nil
	}
	first, err := decode(c.First)
	if err != nil {
		return err
	}
	stream, err := conn.NewStream(ctx, &grpc.StreamDesc{StreamName: string(method.Name()), ServerStreams: method.IsStreamingServer(), ClientStreams: method.IsStreamingClient()}, c.Method)
	if err != nil {
		return err
	}
	emit(event{"type": "ready", "kind": kind(method)})
	if err = stream.SendMsg(first); err != nil && err != io.EOF {
		return err
	}
	if err == nil {
		emit(event{"type": "sent"})
	}
	if !method.IsStreamingClient() {
		_ = stream.CloseSend()
	}

	// Receive independently of input. A server may reject the first
	// message before a client has closed its side of a duplex stream.
	done := make(chan error, 1)
	go func() {
		count := 0
		if headers, err := stream.Header(); err == nil {
			emit(event{"type": "headers", "metadata": printable(headers)})
		}
		for {
			resp := dynamicpb.NewMessage(method.Output())
			err := stream.RecvMsg(resp)
			if err == io.EOF {
				if count == 0 && !method.IsStreamingServer() {
					done <- errors.New("Missing gRPC reply")
				} else {
					done <- nil
				}
				return
			}
			if err != nil {
				done <- err
				return
			}
			body, err := (protojson.MarshalOptions{Resolver: types, EmitUnpopulated: true, Indent: "  "}).Marshal(resp)
			if err != nil {
				done <- errors.New("Cannot decode reply")
				return
			}
			if len(body) > 4<<20 {
				done <- errors.New("Reply exceeds display limit")
				return
			}
			count++
			emit(event{"type": "message", "body": string(body)})
			if !method.IsStreamingServer() {
				done <- nil
				return
			}
		}
	}()
	// The parent keeps stdin open even after a half-close. EOF means
	// the application has exited and the remote call must be cancelled.
	commands := make(chan []byte)
	go func() {
		defer close(commands)
		for input.Scan() {
			data := append([]byte(nil), input.Bytes()...)
			select {
			case <-ctx.Done():
				return
			case commands <- data:
			}
		}
	}()
	closed := !method.IsStreamingClient()
	for {
		select {
		case err := <-done:
			*trailers = printable(stream.Trailer())
			return err
		case <-ctx.Done():
			return status.FromContextError(ctx.Err()).Err()
		case line, ok := <-commands:
			if !ok {
				return status.Error(codes.Canceled, "Client disconnected")
			}
			var command struct {
				Finish bool
				Body   string
			}
			if closed || json.Unmarshal(line, &command) != nil {
				return errors.New("Unexpected input")
			}
			if command.Finish {
				closed = true
				if err := stream.CloseSend(); err != nil {
					return err
				}
				emit(event{"type": "finished"})
				continue
			}
			msg, err := decode(command.Body)
			if err != nil {
				emit(event{"type": "invalid", "message": err.Error()})
				continue
			}
			if err = stream.SendMsg(msg); err == nil {
				emit(event{"type": "sent"})
			} else if err != io.EOF {
				return err
			}
		}
	}
}

func run(input *bufio.Scanner, trailers *metadata.MD) error {
	var c config
	if !input.Scan() || json.Unmarshal(input.Bytes(), &c) != nil || c.Timeout <= 0 || c.Timeout > 300000 {
		return errors.New("Invalid gRPC settings")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(c.Timeout)*time.Millisecond)
	defer cancel()
	ctx, err := outgoing(ctx, c.Metadata)
	if err != nil {
		return err
	}
	var files *protoregistry.Files
	var names map[string]bool
	var conn *grpc.ClientConn
	if c.Schema != "" {
		files, err = localFiles(ctx, c.Schema, c.Imports)
		if err != nil {
			return err
		}
	}
	if c.Schema == "" || !c.List {
		conn, err = open(c)
		if err != nil {
			return err
		}
		defer conn.Close()
	}
	if c.Schema == "" {
		if c.List {
			c.Method = ""
		}
		files, names, err = reflection(ctx, conn, c.Method)
		if err != nil {
			return err
		}
	}
	if c.List {
		list, err := methods(files, names)
		if err == nil {
			emit(event{"type": "methods", "items": list})
		}
		return err
	}
	return invoke(ctx, conn, files, c, input, trailers)
}

func main() {
	input := bufio.NewScanner(os.Stdin)
	input.Buffer(make([]byte, 4096), 2<<20)
	var trailers metadata.MD
	err := run(input, &trailers)
	code, message := codes.OK, ""
	if err != nil {
		st := status.Convert(err)
		code, message = st.Code(), st.Message()
	}
	emit(event{"type": "end", "code": int(code), "status": code.String(), "message": message, "trailers": trailers})
}
