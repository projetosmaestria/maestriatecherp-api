# Autores do produto (módulo Editora)

Levantamento e decisões de 02/12/2026 para levar os "Autores" do SAX desktop ao SAX Web.

## O que existe no desktop

Há dois modelos com o mesmo nome:

| | Modelo antigo (068 - Autores) | Modelo da Editora (em uso) |
|---|---|---|
| Cadastro | `_publico.autores` (CODIGO, NOME) — `Autores.pas` / `CadAutor.pas` | o autor é um fornecedor (`cad_forn`) |
| Vínculo | `_publico.autor_prod` (PRODUTO, AUTOR, SEQ) | `_publico.autores_edicao_produto` (PRODUTO_ID, AUTOR_ID, COMISSAO) |
| Onde | aba "Autores" do produto (`tshAutores`), **sempre oculta** | produto, aba Edição > Autores (modo editora) |
| Uso | consulta de produtos e busca do PDV mostram o 1º autor (`SEQ = 1`) | apuração e comissão de direitos autorais (EDITORA/View) |
| Menu | Cadastros > Produtos > 068, só com o sistema da empresa "L" (Livraria) | — |

Defeitos encontrados no desktop:

1. `CadProdutos.btnGravarClick` apagava `autor_prod` e regravava a partir da `GridAutor`, que nunca é carregada (aba oculta): cada gravação do produto perdia os autores do modelo antigo. Corrigido no ramo `tarefa/produto-autores` do `newsax` (só apaga/grava com a aba visível).
2. `Autores.pas` conferia `068.03` (Alterar) para excluir e `068.04` (Excluir) para relatórios; corrigido para `068.04` e `068.05`. O botão Relatórios não faz nada.

## Decisões aprovadas

1. O SAX Web leva o modelo da Editora: autores do produto = fornecedores + % de comissão (`autores_edicao_produto`).
2. A tela 068 (autores simples) não é migrada como listagem nova.
3. Seção "Autores" no cadastro de produtos (busca compartilhada de fornecedor, comissão, sem repetir autor), só com o módulo Editora contratado (`empresas_liberacao.editora`, `utils/modulos_cliente.js`). Sem o módulo, a seção só aparece para consulta quando o produto já tem autores, e a API não mexe nos gravados.
4. Permissão: a do produto (`009.02`/`009.03`); sem código novo.
5. API: grava junto com o produto, na mesma transação, com auditoria ("Autores (comissão de direitos autorais)" no histórico do produto) e 422 para autor inexistente, comissão fora de 0–100%, autor repetido ou soma acima de 100% (a soma é regra nova; o desktop não conferia).
6. Catálogos de Produtos (só com a Editora): coluna "Autores" (nome e %), coluna e filtro "Comissão dos autores (%)" (soma) e filtro "Autor".
7. Apuração e comissão de direitos autorais ficam fora desta etapa.

## Revisão do banco (02/12/2026, dentalpress2019)

- `autores_edicao_produto`: 99 vínculos, 72 produtos, 43 autores; sem órfãos, autores inativos, repetidos, comissão fora de 0–100% ou soma acima de 100% (1 a 4 autores por produto). `autores` e `autor_prod` vazias.
- Chaves estrangeiras: produto (`cad_prod`, ON DELETE CASCADE) e autor (`cad_forn`, RESTRICT). Sem índice único em (PRODUTO_ID, AUTOR_ID): a API barra o repetido. Nenhum script necessário.

## Correções depois da entrega

- 03/12/2026: a coluna "Autores" da listagem respondia 500 ("Illegal mix of collations": nome do fornecedor em latin1 e o `FORMAT` da comissão no conjunto da conexão). Os dois lados passam por `CONVERT(... USING utf8mb4)` em `produto_filtros.js`.

## Wiki

Post "SAX Web: cadastro de produtos" (2789) revisado em 03/12/2026: seção Autores (módulo Editora), validação, histórico, coluna, filtros, Pontos de atenção, permissões e celular, com prints do demo (`demo/dados/produto_autores.js`).
