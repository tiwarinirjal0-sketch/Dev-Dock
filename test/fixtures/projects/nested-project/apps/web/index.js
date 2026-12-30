import express from 'express';

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'nested-project', root: 'apps/web' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Nested project listening on ${PORT}`);
});
