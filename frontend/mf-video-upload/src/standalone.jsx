import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import UploadApp from "./UploadApp";

ReactDOM.createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <UploadApp />
  </BrowserRouter>
);
