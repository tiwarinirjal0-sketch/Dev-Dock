const http = require('http');

const PORT = process.env.PORT || 4100;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', service: 'custom-dockerfile' }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Custom Dockerfile server listening on ${PORT}`);
});
