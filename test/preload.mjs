import { endpoint } from "../dist/venue.js";
import https from "node:https";
https.request = () => {
  throw Error("External requests forbidden");
};
endpoint.baseUrl = process.env.MOCK_URL;
