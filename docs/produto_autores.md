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

## Pendências

- Revisão do banco (contagens, órfãos, repetidos, `SHOW CREATE TABLE` de `autores`, `autor_prod`, `autores_edicao_produto`) nas bases com o módulo Editora ou o sistema "L": sem acesso ao MySQL em 02/12/2026.
- Revisão do post da wiki de Produtos com a seção Autores (prints no demo com o módulo Editora ligado).
