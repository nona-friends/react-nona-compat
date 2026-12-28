export const socketOptions = {
  builtins: ['stream', 'buffer', 'util', 'crypto', 'zlib'],
  inject: ['./client/ws-buffer.js'],
  define: {
    'process.env.WS_NO_BUFFER_UTIL': 'true',
    'process.env.WS_NO_UTF_8_VALIDATE': 'true'
  }
}
