import Markdown from "react-markdown";
export function AnswerText({text}:{text:string}){
 return <div className="prose"><Markdown skipHtml disallowedElements={["img","a"]} unwrapDisallowed>{text}</Markdown></div>
}
export function SourceLine({line}:{line:string}){
 if(line.length>1600)return <code>{line}</code>
 const parts=line.split(/(\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|function|if|else|import|export|return|from|async|await|class|new|try|catch|throw|true|false|null|interface|type|default)\b|\b\d+\b|\b\w+(?=\())/g)
 return <code>{parts.map((s,i)=>i%2?<span key={i} className={s.startsWith("//")?"comment":/^['"]/.test(s)?"string":/^\d/.test(s)?"number":parts[i+1]?.startsWith("(")?"call":"keyword"}>{s}</span>:s)}</code>
}
