package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/health"
	pb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/metadata"
	refservice "google.golang.org/grpc/reflection"
	alpha "google.golang.org/grpc/reflection/grpc_reflection_v1alpha"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

func writeProto(t *testing.T, dir, name, source string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

type record struct {
	Type, Kind, Body, Message, Status string
	Items                             []methodInfo
	Metadata, Trailers                metadata.MD
	Code                              int
}

// Exercise the same newline-delimited commands and event encoding as the
// desktop, keeping stdin open after Finish. These tests run serially.
func exchange(t *testing.T, commands ...any) []record {
	t.Helper()
	in, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	defer writer.Close()
	encoder := json.NewEncoder(writer)
	for _, command := range commands {
		if err := encoder.Encode(command); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	previousIn, previousOut, previousEnd := os.Stdin, output, ended
	os.Stdin, output, ended = in, json.NewEncoder(&out), false
	defer func() { os.Stdin, output, ended = previousIn, previousOut, previousEnd }()
	main()
	var records []record
	for _, line := range bytes.Split(bytes.TrimSpace(out.Bytes()), []byte{'\n'}) {
		var rec record
		if err := json.Unmarshal(line, &rec); err != nil {
			t.Fatal(err)
		}
		if len(records) > 0 && records[len(records)-1].Type == "end" {
			t.Fatal("event after terminal record")
		}
		records = append(records, rec)
	}
	if records[len(records)-1].Type != "end" {
		t.Fatalf("missing end: %+v", records)
	}
	return records
}

func listen(t *testing.T, server *grpc.Server) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(server.Stop)
	go server.Serve(lis)
	return lis.Addr().String()
}

func TestSchemaImportsAndDiscovery(t *testing.T) {
	dir, imports := t.TempDir(), t.TempDir()
	writeProto(t, dir, "local/value.proto", `syntax = "proto3";
		package sample;
		import "shared/request.proto";
		service Hidden { rpc Test(Request) returns (Request); }`)
	writeProto(t, imports, "shared/request.proto", `syntax = "proto3";
		package sample;
		message Request { int64 number = 1; bytes data = 2; }`)
	file := writeProto(t, dir, "demo.proto", `syntax = "proto3";
		package sample;
		import "local/value.proto";
		import "shared/request.proto";
		service Demo {
			rpc Watch(Request) returns (stream Request);
			rpc Collect(stream Request) returns (Request);
			rpc Echo(Request) returns (Request);
			rpc Chat(stream Request) returns (stream Request);
		}`)
	if _, err := localFiles(t.Context(), file, ""); !errors.Is(err, errSchema) {
		t.Fatalf("unexpected result without import directory: %v", err)
	}
	files, err := localFiles(t.Context(), file, imports)
	if err != nil {
		t.Fatal(err)
	}
	items, err := methods(files, map[string]bool{"sample.Demo": true})
	if err != nil || len(items) != 4 {
		t.Fatalf("filtered discovery: %+v, %v", items, err)
	}
	for i, want := range [][2]string{{"Chat", "bidi-streaming"}, {"Collect", "client-streaming"}, {"Echo", "unary"}, {"Watch", "server-streaming"}} {
		item := items[i]
		if item.Path != "/sample.Demo/"+want[0] || item.Kind != want[1] {
			t.Fatalf("wrong path or mode: %+v", item)
		}
		var sample map[string]any
		if json.Unmarshal([]byte(item.Template), &sample) != nil || sample["number"] != "0" || sample["data"] != "" {
			t.Fatalf("unexpected protobuf template: %s", item.Template)
		}
	}
	// Local discovery must not even need a server target.
	got := exchange(t, config{List: true, Timeout: 5000, Schema: file, Imports: imports})
	if len(got) != 2 || got[0].Type != "methods" || len(got[0].Items) != 5 || got[1].Code != 0 {
		t.Fatalf("local list: %+v", got)
	}
}

func TestSelectedSchemaBoundary(t *testing.T) {
	dir, imports := t.TempDir(), t.TempDir()
	const simple = `syntax = "proto3"; message Value { int64 n = 1; }`
	file := writeProto(t, dir, "selected.proto", simple)
	writeProto(t, imports, "missing.proto", simple)
	bad := writeProto(t, dir, "bad.proto", "syntax = not-valid; private-text")
	other := writeProto(t, dir, "value.txt", simple)
	outside := writeProto(t, dir, "child/main.proto", `syntax = "proto3"; import "../selected.proto";`)
	for _, test := range [][2]string{
		{"selected.proto", ""}, {file, "relative"}, {other, ""}, {bad, ""}, {outside, ""},
		{filepath.Join(dir, "missing.proto"), imports},
	} {
		if _, err := localFiles(t.Context(), test[0], test[1]); !errors.Is(err, errSchema) {
			t.Fatalf("unexpected schema result for %s: %v", filepath.Base(test[0]), err)
		}
	}
	t.Run("external symlink", func(t *testing.T) {
		if err := os.Symlink(imports, filepath.Join(dir, "linked")); err != nil {
			t.Skip(err)
		}
		withLink := writeProto(t, dir, "link.proto", `syntax = "proto3"; import "linked/missing.proto";`)
		if _, err := localFiles(t.Context(), withLink, ""); !errors.Is(err, errSchema) {
			t.Fatalf("unexpected linked import result: %v", err)
		}
	})
}

func TestSchemaBudgets(t *testing.T) {
	dir := t.TempDir()
	file := writeProto(t, dir, "main.proto", `syntax = "proto3"; import "large.proto";`)
	large := writeProto(t, dir, "large.proto", "")
	if err := os.Truncate(large, maxSchemaBytes); err != nil {
		t.Fatal(err)
	}
	if _, err := localFiles(t.Context(), file, ""); !errors.Is(err, errBudget) {
		t.Fatalf("aggregate byte budget: %v", err)
	}
	var source strings.Builder
	source.WriteString(`syntax = "proto3";`)
	for i := 0; i < maxSchemaFiles; i++ {
		name := fmt.Sprintf("shared/%d.proto", i)
		writeProto(t, dir, name, `syntax = "proto3";`)
		fmt.Fprintf(&source, "import %q;\n", name)
	}
	writeProto(t, dir, "main.proto", source.String())
	if _, err := localFiles(t.Context(), file, ""); !errors.Is(err, errBudget) {
		t.Fatalf("file count including selected source: %v", err)
	}
}

func echoNumbers(_ any, stream grpc.ServerStream) error {
	md, _ := metadata.FromIncomingContext(stream.Context())
	if !slices.Equal(md.Get("x-tag"), []string{"a", "b"}) || !slices.Equal(md.Get("x-data-bin"), []string{"\x00\xff"}) {
		return status.Error(codes.InvalidArgument, "incorrect metadata")
	}
	stream.SetTrailer(metadata.Pairs("x-data-bin", "\xff\x00"))
	if err := stream.SendHeader(metadata.Pairs("x-tag", "ok")); err != nil {
		return err
	}
	for {
		value := new(wrapperspb.Int64Value)
		if err := stream.RecvMsg(value); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		if err := stream.SendMsg(value); err != nil {
			return err
		}
	}
}

func TestStreamingProtocol(t *testing.T) {
	file := writeProto(t, t.TempDir(), "numbers.proto", `syntax = "proto3";
		package sample;
		import "google/protobuf/wrappers.proto";
		service Numbers {
			rpc Echo(stream google.protobuf.Int64Value) returns (stream google.protobuf.Int64Value);
		}`)
	server := grpc.NewServer()
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "sample.Numbers",
		Streams: []grpc.StreamDesc{{
			StreamName: "Echo", Handler: echoNumbers, ClientStreams: true, ServerStreams: true,
		}},
	}, nil)
	const high, low = `"9223372036854775807"`, `"-9223372036854775808"`
	c := config{Target: listen(t, server), Schema: file, Method: "/sample.Numbers/Echo", First: high,
		Metadata: [][2]string{{"x-tag", "a"}, {"x-tag", "b"}, {"x-data-bin", "AP8="}}, Timeout: 5000}
	got := exchange(t, c, event{"body": `"9223372036854775808"`}, event{"body": low}, event{"finish": true})
	end := got[len(got)-1]
	if got[0].Type != "ready" || got[0].Kind != "bidi-streaming" || end.Code != 0 ||
		!slices.Equal(end.Trailers.Get("x-data-bin"), []string{"/wA="}) {
		t.Fatalf("unexpected exchange: %+v", got)
	}
	counts := map[string]int{}
	var replies []string
	for _, rec := range got {
		counts[rec.Type]++
		if rec.Type == "headers" && !slices.Equal(rec.Metadata.Get("x-tag"), []string{"ok"}) {
			t.Fatalf("wrong response metadata: %+v", rec.Metadata)
		}
		if rec.Type == "message" {
			replies = append(replies, rec.Body)
		}
	}
	if !slices.Equal(replies, []string{high, low}) || counts["headers"] != 1 || counts["sent"] != 2 ||
		counts["invalid"] != 1 || counts["finished"] != 1 {
		t.Fatalf("invalid message should leave the stream usable: %+v", got)
	}
	for _, bad := range []config{
		{Target: c.Target, Schema: file, Method: c.Method, First: "not-json", Timeout: 5000},
		{Target: c.Target, Schema: file, Method: "/sample.Numbers/Missing", First: high, Timeout: 5000},
		{List: true, Schema: file, Metadata: [][2]string{{"x-data-bin", "!"}}, Timeout: 5000},
		{List: true, Schema: file, Metadata: [][2]string{{"grpc-status", "0"}}, Timeout: 5000},
		{List: true, Schema: file, Timeout: 300001},
	} {
		records := exchange(t, bad)
		if len(records) != 1 || records[0].Code == 0 {
			t.Fatalf("invalid request should fail before ready: %+v", records)
		}
	}
}

func TestReflectedHealth(t *testing.T) {
	for _, version := range []string{"v1", "v1alpha"} {
		t.Run(version, func(t *testing.T) {
			server := grpc.NewServer()
			pb.RegisterHealthServer(server, health.NewServer())
			if version == "v1" {
				refservice.RegisterV1(server)
			} else {
				alpha.RegisterServerReflectionServer(server, refservice.NewServer(refservice.ServerOptions{Services: server}))
			}
			c := config{List: true, Timeout: 5000, Target: listen(t, server)}
			got := exchange(t, c)
			const check = "/grpc.health.v1.Health/Check"
			if len(got) != 2 || got[0].Type != "methods" || got[1].Code != 0 ||
				!slices.ContainsFunc(got[0].Items, func(m methodInfo) bool { return m.Path == check && m.Kind == "unary" }) {
				t.Fatalf("reflection discovery: %+v", got)
			}
			c.List, c.Method, c.First = false, check, "{}"
			got = exchange(t, c)
			if got[len(got)-1].Code != 0 || !slices.ContainsFunc(got, func(r record) bool {
				var body map[string]string
				return r.Type == "message" && json.Unmarshal([]byte(r.Body), &body) == nil && body["status"] == "SERVING"
			}) {
				t.Fatalf("reflected method invocation: %+v", got)
			}
		})
	}
}
