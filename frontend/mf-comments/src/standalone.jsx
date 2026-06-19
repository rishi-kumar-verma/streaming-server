import React from "react";
import ReactDOM from "react-dom/client";
import { ApolloClient, ApolloProvider, InMemoryCache, createHttpLink } from "@apollo/client";
import Comments from "./Comments";

const client = new ApolloClient({
  link: createHttpLink({ uri: "http://localhost:4000/graphql" }),
  cache: new InMemoryCache(),
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <ApolloProvider client={client}>
    <div style={{ maxWidth: 720, margin: "40px auto", padding: 20, color: "#eee", background: "#0f0f10", minHeight: "100vh" }}>
      <Comments videoId="demo" />
    </div>
  </ApolloProvider>
);
