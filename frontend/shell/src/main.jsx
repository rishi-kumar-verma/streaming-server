import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ApolloClient, InMemoryCache, ApolloProvider, createHttpLink } from "@apollo/client";
import { setContext } from "@apollo/client/link/context";

import App from "./App";
import { AuthProvider } from "./auth";

// ---------------------------------------------------------------------
// Apollo Client wired to the gateway. The auth link reads the JWT from
// localStorage on every request so all microfrontends share state.
// In production (Vercel), VITE_GATEWAY_URL points to the Railway gateway.
// ---------------------------------------------------------------------
const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL || "http://localhost:4000/graphql";
const httpLink = createHttpLink({ uri: GATEWAY_URL });
const authLink = setContext((_, { headers }) => {
  const token = localStorage.getItem("streamly.token");
  return {
    headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  };
});
const client = new ApolloClient({
  link: authLink.concat(httpLink),
  cache: new InMemoryCache(),
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ApolloProvider client={client}>
      <AuthProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AuthProvider>
    </ApolloProvider>
  </React.StrictMode>
);
