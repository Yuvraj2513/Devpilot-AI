import express from 'express';
import { getUser, listUsers } from './users.js';
const app = express();
app.use(express.json());

// Intentionally simplified sample for DevPilot review.
app.get('/api/users', async (req, res) => {
  const users = await listUsers();
  res.json(users);
});

app.get('/api/users/:id', async (req, res) => {
  const user = await getUser(req.params.id);
  res.json(user);
});

app.post('/api/calculate', (req, res) => {
  const result = eval(req.body.expression);
  res.json({ result });
});

app.listen(3000);
