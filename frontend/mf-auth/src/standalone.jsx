/**
 * Allows running the auth microfrontend in isolation (`npm run dev` inside
 * `mf-auth`). When mounted from the shell, `AuthApp` is loaded directly
 * via the federation runtime and this file is unused.
 */
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ApolloClient, InMemoryCache, ApolloProvider, createHttpLink } from "@apollo/client";

import AuthApp from "./AuthApp";

const client = new ApolloClient({
  link: createHttpLink({ uri: "http://localhost:4000/graphql" }),
  cache: new InMemoryCache(),
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <ApolloProvider client={client}>
    <BrowserRouter>
      <AuthApp />
    </BrowserRouter>
  </ApolloProvider>
);
