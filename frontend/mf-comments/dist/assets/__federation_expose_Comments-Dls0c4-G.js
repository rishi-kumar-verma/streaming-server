import{importShared as u}from"./__federation_fn_import-BbV8BTp7.js";import{r as h}from"./index-CtmpQeow.js";var p={exports:{}},m={};/**
 * @license React
 * react-jsx-runtime.production.min.js
 *
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */var b=h,j=Symbol.for("react.element"),_=Symbol.for("react.fragment"),S=Object.prototype.hasOwnProperty,C=b.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,k={key:!0,ref:!0,__self:!0,__source:!0};function x(o,e,i){var n,s={},a=null,l=null;i!==void 0&&(a=""+i),e.key!==void 0&&(a=""+e.key),e.ref!==void 0&&(l=e.ref);for(n in e)S.call(e,n)&&!k.hasOwnProperty(n)&&(s[n]=e[n]);if(o&&o.defaultProps)for(n in e=o.defaultProps,e)s[n]===void 0&&(s[n]=e[n]);return{$$typeof:j,type:o,key:a,ref:l,props:s,_owner:C.current}}m.Fragment=_;m.jsx=x;m.jsxs=x;p.exports=m;var t=p.exports;const E=await u("react"),{useState:R}=E,{gql:y,useQuery:w,useMutation:I}=await u("@apollo/client"),d=y`
  query Comments($videoId: ID!) {
    comments(videoId: $videoId, limit: 50) {
      id
      videoId
      userId
      username
      content
      likes
      createdAt
    }
  }
`,O=y`
  mutation Create($input: CreateCommentInput!) {
    createComment(input: $input) {
      id videoId userId username content likes createdAt
    }
  }
`;function A({videoId:o}){const[e,i]=R(""),{data:n,loading:s,error:a}=w(d,{variables:{videoId:o}}),[l,f]=I(O,{update(r,{data:{createComment:c}}){const g=r.readQuery({query:d,variables:{videoId:o}});r.writeQuery({query:d,variables:{videoId:o},data:{comments:[c,...g?.comments||[]]}})}});async function v(r){if(r.preventDefault(),!localStorage.getItem("streamly.token"))return alert("Sign in to comment");e.trim()&&(await l({variables:{input:{videoId:o,content:e.trim()}}}),i(""))}return t.jsxs("section",{style:{marginTop:24},children:[t.jsxs("h3",{style:{marginBottom:12},children:[n?.comments?.length||0," Comments"]}),t.jsxs("form",{onSubmit:v,style:{display:"flex",gap:8,marginBottom:24},children:[t.jsx("input",{className:"comment-input",placeholder:"Add a comment…",value:e,onChange:r=>i(r.target.value),style:{flex:1,background:"var(--bg)",border:"1px solid var(--border)",borderRadius:8,padding:"10px 12px",color:"var(--text)",fontFamily:"inherit"}}),t.jsx("button",{type:"submit",className:"btn btn-primary",disabled:f.loading,children:"Comment"})]}),s&&t.jsx("div",{className:"empty",children:"Loading comments…"}),a&&t.jsx("div",{className:"form-error",children:a.message}),t.jsx("ul",{style:{listStyle:"none",padding:0,display:"flex",flexDirection:"column",gap:16},children:n?.comments?.map(r=>t.jsxs("li",{style:{display:"flex",gap:12},children:[t.jsx("div",{style:{width:36,height:36,borderRadius:"50%",background:"var(--bg-elev-2)",display:"grid",placeItems:"center",fontSize:14,fontWeight:600,color:"var(--accent)",flexShrink:0},children:r.username?.[0]?.toUpperCase()}),t.jsxs("div",{children:[t.jsxs("div",{style:{fontSize:13,color:"var(--text-mute)",marginBottom:2},children:["@",r.username," · ",new Date(r.createdAt).toLocaleString()]}),t.jsx("div",{style:{whiteSpace:"pre-wrap"},children:r.content}),t.jsxs("div",{style:{marginTop:4,fontSize:13,color:"var(--text-mute)"},children:["👍 ",r.likes]})]})]},r.id))})]})}export{A as default,t as j};
