// Package main provides streaming gRPC over one pair of private pipes.
// Only the caller can select a local schema. A server cannot request files.
package main

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/bufbuild/protocompile"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	r "google.golang.org/grpc/reflection/grpc_reflection_v1"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
)

var errSchema = errors.New("Cannot load the protobuf schema or its imports")
var errBudget = errors.New("Schema exceeds the client limits")

const (
	maxSchemaFiles = 256
	maxSchemaBytes = 16 << 20
)

// Resolve imports relative to the chosen source directory or one extra
// explicitly chosen root. OpenRoot also checks symlinks along the path.
func localFiles(ctx context.Context, file, imports string) (*protoregistry.Files, error) {
	if !filepath.IsAbs(file) || !strings.HasSuffix(file, ".proto") {
		return nil, errSchema
	}
	dirs := []string{filepath.Dir(file)}
	if imports != "" && imports != dirs[0] {
		if !filepath.IsAbs(imports) {
			return nil, errSchema
		}
		dirs = append(dirs, imports)
	}
	var roots []*os.Root
	for _, dir := range dirs {
		root, err := os.OpenRoot(dir)
		if err != nil {
			return nil, errSchema
		}
		defer root.Close()
		roots = append(roots, root)
	}
	source := filepath.Base(file)
	remaining := int64(maxSchemaBytes)
	loaded := make(map[string]bool)
	exceeded := false
	var mu sync.Mutex
	resolver := &protocompile.SourceResolver{Accessor: func(path string) (io.ReadCloser, error) {
		mu.Lock()
		defer mu.Unlock()
		if !fs.ValidPath(path) || !strings.HasSuffix(path, ".proto") {
			return nil, errSchema
		}
		search := roots
		if path == source {
			// A missing selected file must not be replaced by a namesake
			// from a directory approved only for resolving imports.
			search = roots[:1]
		}
		for _, root := range search {
			info, err := root.Stat(path)
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil || !info.Mode().IsRegular() {
				return nil, errSchema
			}
			if info.Size() > remaining || (!loaded[path] && len(loaded) >= maxSchemaFiles) {
				exceeded = true
				return nil, errBudget
			}
			f, err := root.Open(path)
			if err != nil {
				return nil, errSchema
			}
			data, err := io.ReadAll(io.LimitReader(f, remaining+1))
			f.Close()
			if err != nil {
				return nil, errSchema
			}
			remaining -= int64(len(data))
			if remaining < 0 {
				exceeded = true
				return nil, errBudget
			}
			loaded[path] = true
			return io.NopCloser(strings.NewReader(string(data))), nil
		}
		return nil, fs.ErrNotExist
	}}
	compiler := protocompile.Compiler{Resolver: protocompile.WithStandardImports(resolver), MaxParallelism: 1}
	compiled, err := compiler.Compile(ctx, source)
	// The compiler may report a generic syntax error for an import that
	// the accessor rejected. Preserve the actionable limit error.
	mu.Lock()
	overBudget := exceeded
	mu.Unlock()
	if overBudget {
		return nil, errBudget
	}
	if err != nil {
		return nil, errSchema
	}
	files := new(protoregistry.Files)
	var add func(protoreflect.FileDescriptor) error
	add = func(fd protoreflect.FileDescriptor) error {
		if _, err := files.FindFileByPath(fd.Path()); err == nil {
			return nil
		}
		if files.NumFiles() >= maxSchemaFiles {
			return errBudget
		}
		if err := files.RegisterFile(fd); err != nil {
			return errSchema
		}
		for i := 0; i < fd.Imports().Len(); i++ {
			if err := add(fd.Imports().Get(i).FileDescriptor); err != nil {
				return err
			}
		}
		return nil
	}
	return files, add(compiled[0])
}

// v1 and v1alpha reflection use the same field numbers. Keep a single
// reflection stream because the peer can elide previously sent files.
func reflection(ctx context.Context, conn *grpc.ClientConn, method string) (*protoregistry.Files, map[string]bool, error) {
	for _, version := range []string{"v1", "v1alpha"} {
		files, names, err := reflectVersion(ctx, conn, method, version)
		if status.Code(err) != codes.Unimplemented || version == "v1alpha" {
			return files, names, err
		}
	}
	return nil, nil, errSchema
}

func reflectVersion(ctx context.Context, conn *grpc.ClientConn, method, version string) (*protoregistry.Files, map[string]bool, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stream, err := conn.NewStream(ctx, &grpc.StreamDesc{ServerStreams: true, ClientStreams: true},
		"/grpc.reflection."+version+".ServerReflection/ServerReflectionInfo")
	if err != nil {
		return nil, nil, err
	}
	defer stream.CloseSend()
	budget := maxSchemaBytes
	ask := func(req *r.ServerReflectionRequest) (*r.ServerReflectionResponse, error) {
		if err := stream.SendMsg(req); err != nil && err != io.EOF {
			return nil, err
		}
		reply := new(r.ServerReflectionResponse)
		if err := stream.RecvMsg(reply); err != nil {
			return nil, err
		}
		budget -= proto.Size(reply)
		if budget < 0 {
			return nil, errBudget
		}
		if fail := reply.GetErrorResponse(); fail != nil {
			if fail.ErrorCode == 0 {
				return nil, errSchema
			}
			return nil, status.Error(codes.Code(fail.ErrorCode), "Server reflection failed")
		}
		return reply, nil
	}
	names := map[string]bool{}
	if method != "" {
		parts := strings.Split(method, "/")
		if len(parts) != 3 || parts[1] == "" {
			return nil, nil, errSchema
		}
		names[parts[1]] = true
	} else {
		reply, err := ask(&r.ServerReflectionRequest{MessageRequest: &r.ServerReflectionRequest_ListServices{}})
		if err != nil {
			return nil, nil, err
		}
		services := reply.GetListServicesResponse().GetService()
		if len(services) > 256 {
			return nil, nil, errBudget
		}
		for _, s := range services {
			if !strings.HasPrefix(s.Name, "grpc.reflection.") {
				names[s.Name] = true
			}
		}
	}
	known := map[string]bool{}
	set := new(descriptorpb.FileDescriptorSet)
	load := func(req *r.ServerReflectionRequest) error {
		reply, err := ask(req)
		if err != nil {
			return err
		}
		descriptors := reply.GetFileDescriptorResponse()
		if descriptors == nil {
			return errSchema
		}
		for _, wire := range descriptors.FileDescriptorProto {
			def := new(descriptorpb.FileDescriptorProto)
			if err := proto.Unmarshal(wire, def); err != nil {
				return errSchema
			}
			if known[def.GetName()] {
				continue
			}
			if len(known) >= maxSchemaFiles {
				return errBudget
			}
			known[def.GetName()] = true
			set.File = append(set.File, def)
		}
		return nil
	}
	for name := range names {
		if err := load(&r.ServerReflectionRequest{MessageRequest: &r.ServerReflectionRequest_FileContainingSymbol{FileContainingSymbol: name}}); err != nil {
			return nil, nil, err
		}
	}
	for i := 0; i < len(set.File); i++ {
		for _, dep := range set.File[i].Dependency {
			if !known[dep] {
				if err := load(&r.ServerReflectionRequest{MessageRequest: &r.ServerReflectionRequest_FileByFilename{FileByFilename: dep}}); err != nil {
					return nil, nil, err
				}
				if !known[dep] {
					return nil, nil, errSchema
				}
			}
		}
	}
	files, err := protodesc.NewFiles(set)
	if err != nil {
		return nil, nil, errSchema
	}
	return files, names, nil
}

type methodInfo struct {
	Path     string `json:"path"`
	Kind     string `json:"kind"`
	Template string `json:"template"`
}

func kind(d protoreflect.MethodDescriptor) string {
	if d.IsStreamingClient() && d.IsStreamingServer() {
		return "bidi-streaming"
	}
	if d.IsStreamingClient() {
		return "client-streaming"
	}
	if d.IsStreamingServer() {
		return "server-streaming"
	}
	return "unary"
}

func methods(files *protoregistry.Files, names map[string]bool) ([]methodInfo, error) {
	var methods []methodInfo
	size := 0
	files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		for i := 0; i < fd.Services().Len(); i++ {
			svc := fd.Services().Get(i)
			if names != nil && !names[string(svc.FullName())] {
				continue
			}
			for j := 0; j < svc.Methods().Len(); j++ {
				d := svc.Methods().Get(j)
				sample, err := (protojson.MarshalOptions{EmitUnpopulated: true, AllowPartial: true, Indent: "  "}).Marshal(dynamicpb.NewMessage(d.Input()))
				if err != nil || len(sample) > 60000 {
					sample = []byte("{}")
				}
				path := "/" + string(svc.FullName()) + "/" + string(d.Name())
				size += len(sample) + len(path)
				if len(path) > 1024 || len(methods) >= 2048 || size > 1<<20 {
					size = -1
					return false
				}
				methods = append(methods, methodInfo{path, kind(d), string(sample)})
			}
		}
		return true
	})
	if size < 0 {
		return nil, errBudget
	}
	if len(methods) == 0 {
		return nil, errors.New("No gRPC services found")
	}
	sort.Slice(methods, func(i, j int) bool { return methods[i].Path < methods[j].Path })
	return methods, nil
}
