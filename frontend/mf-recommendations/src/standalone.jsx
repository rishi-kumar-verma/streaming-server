import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ApolloClient, ApolloProvider, InMemoryCache, createHttpLink } from "@apollo/client";
import Recommendations from "./Recommendations";

const client = new ApolloClient({
  link: createHttpLink({ uri: "http://localhost:4000/graphql" }),
  cache: new InMemoryCache(),
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <ApolloProvider client={client}>
    <BrowserRouter>
      <div style={{ padding: 24, color: "#eee", background: "#0f0f10", minHeight: "100vh" }}>
        <Recommendations mode="trending" />
      </div>
    </BrowserRouter>
  </ApolloProvider>
);
