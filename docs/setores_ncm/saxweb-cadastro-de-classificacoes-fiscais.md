# SAX Web: cadastro de classificações fiscais (rascunho da revisão — 18/11/2026, não publicado)

Slug: `saxweb-cadastro-de-classificacoes-fiscais` · Categorias: SAXWEB, Venda / Faturamento
Prints (dados fictícios do ambiente de demonstração): `ncm_listagem.png`, `ncm_colunas.png`, `ncm_filtro_avancado.png`,
`ncm_mais_acoes.png`, `ncm_regras.png` e as versões `_390` (celular).

## Introdução

A classificação fiscal é a NCM (Nomenclatura Comum do Mercosul) usada no produto, na grade e nas regras fiscais
(ICMS, IPI, CFOP, PIS/Cofins, FCP, IBS/CBS...).

**Onde fica:** Venda e Faturamento > Tributações > Classificações Fiscais.

## Listagem

- **Buscar:** NCM com ou sem pontos (ex.: `8539.51` ou `853951`) ou parte da descrição.
- **Uso:** Usadas por produtos (padrão), Sem produtos ou Todas.
- **Filtro avançado:** NCM, EX, descrição, sem descrição, capítulo/posição (4 primeiros dígitos), início e fim da
  vigência, **vigente hoje**, ato (número/ano), código EFD, gera EFD, produtos, produtos ativos, grades e regras
  fiscais que a usam. Filtros prontos: **Usadas por produtos**, **Sem descrição**, **Com EX** e **Vencidas**.
- **Colunas:** padrão NCM, Descrição, Produtos e Vigência; opcionais EX, código, capítulo/posição, ato, código EFD,
  gera EFD, código IBPT, grades, regras fiscais e CEST vinculados.
- **Exportar:** XLSX e CSV (com as colunas da sua grid) e relatório em PDF (até 3.000 classificações por vez).
- **Mais ações (▾ na linha):**
  - **Produtos com este NCM** — abre Cadastros > Produtos filtrada pela NCM (permissão 009.01).
  - **CEST deste NCM** — abre a Tabela CEST com as linhas que valem para a NCM: as ligadas à classificação e as de NCM
    inteira ou do início dela (permissão 473.01).
  - **Regras fiscais que a usam** — janela com o tipo e o código de cada regra, e o total por tipo.

## Cadastrar

| Campo | Para que serve |
|---|---|
| NCM | 8 dígitos (os pontos são colocados sozinhos). |
| EX | Exceção da tabela do IPI (00 = sem exceção). |
| Descrição | Texto oficial da NCM. |
| Início / fim da vigência | Período em que a NCM vale; fim em branco = sem fim. |
| Número e ano do ato | Ato legal que criou ou mudou a NCM. |
| Código EFD-Contribuições / Gera contribuição previdenciária | Dados do bloco P da EFD. |

## Consultar e alterar

A tela mostra quantos produtos usam a classificação (com os mais recentes) e onde mais ela é usada; o **Histórico de
alterações** aparece para quem tem a permissão 065.01.

## Pontos de atenção

- **NCM + EX não repetem:** a mesma NCM pode ser cadastrada com EX diferentes. *(Diferença do SAX desktop: o desktop
  recusa qualquer NCM já cadastrada, mesmo com outro EX.)*
- **Exclusão bloqueada se estiver em uso:** classificação usada por produto, grade ou regra fiscal não é excluída; se
  alguma selecionada estiver em uso, nenhuma é excluída e a mensagem diz onde é usada. Troque a classificação desses
  cadastros antes. *(Diferença do SAX desktop: lá a exclusão zera a NCM dos produtos e exclui; a web não deixa
  produtos sem NCM sem aviso.)*
- **Vigência:** "Vencidas" são as que têm fim de vigência antes de hoje; sem fim (ou com a data "vazia" que o desktop
  grava) contam como vigentes.
- **Permissões** (Aba Venda e Faturamento > Cadastros > Legislações > Federais > 087 - Classificações fiscais):
  01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios.

## No celular

Filtros em duas colunas, grid com "+" para as demais colunas e o menu ▾ com as mesmas ações.
