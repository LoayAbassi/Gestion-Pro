import express from "express";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(express.json());
app.get("/api/v1/health", (_request, response) => {
  response.json({ status: "ok" });
});

app.listen(port, () => {
  console.info(`GestionPro API listening on port ${port}`);
});
