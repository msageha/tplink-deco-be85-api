import type { Problem } from "@/lib/errors";

/** 失敗を、詳しくない人に向けた文で出し、技術的な内容は「詳しい内容」に折りたたむ */
export function ProblemText({ problem }: { problem: Problem }) {
  return (
    <div>
      <p>{problem.summary}</p>
      <details className="mt-1">
        <summary className="cursor-pointer text-sm underline">詳しい内容</summary>
        <p className="break-all font-mono text-sm">{problem.detail}</p>
      </details>
    </div>
  );
}
