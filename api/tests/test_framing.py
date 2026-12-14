"""
別のサイトのページへの埋め込みを防ぐ: 認証が無いので、操作できるページを iframe に埋め込ませてボタンを押させない (clickjacking)。

Web UI のページは build した HTML が要るので、`mise run check-image` が確かめる。
"""

from tests.harness import Stack


def test_api_docs_page_forbids_being_framed_by_other_pages(stack: Stack) -> None:
    """/docs の Swagger UI からはルーターを操作できるので、別のサイトのページに埋め込ませない。"""
    response = stack.api.get("/docs")

    assert response.status_code == 200
    assert response.headers["content-security-policy"] == "frame-ancestors 'none'"
