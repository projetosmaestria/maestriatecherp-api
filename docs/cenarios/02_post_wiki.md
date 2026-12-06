# Post da wiki: "SAX Web: cenários"

Publicado em 06/12/2026: post 8772 (https://www.xkeysti.com.br/wiki/saxweb-cenarios/), público (WP-Members liberado) e
conferido deslogado, com 9 prints do demo (mídias 8763 a 8771: lista, filtro avançado, Exportar, prévia, previsão,
menu do valor, validação, Acesso Negado e celular). O post de Parâmetros do sistema (3697) ganhou o assunto
"Financeiro: cenários e teto de gastos". O texto abaixo é o rascunho de origem.

- Título: SAX Web: cenários
- Slug: `saxweb-cenarios` (o mesmo de `botao_ajuda()` na listagem)
- Categorias: SAXWEB + Financeiro
- Prints: só do ambiente demo (dados fictícios). Já tirados: listagem com a prévia, grade da previsão em alteração,
  visualização no celular (`novidades/2026-12-06-cenarios/1.png` a `3.png`). Faltam: filtros com o filtro avançado,
  menu Exportar, menu do botão direito na grade, aviso de campos pendentes e "Acesso Negado".
- Depois de publicar: marcar "Unrestricted" (WP-Members) e conferir deslogado. Revisar também os posts de
  Parâmetros do sistema (assunto novo "Financeiro: cenários e teto de gastos").

---

O cenário é a previsão de receitas e despesas de cada mês, conta a conta do plano financeiro, para uma empresa e um
ano (e, se quiser, um centro de custo ou um projeto). Serve para montar o orçamento do ano, comparar versões
("otimista", "conservador") e definir o teto de gastos.

**Onde fica:** Financeiro > Cenários.

## Listagem

- **Filtros:** busca (descrição, código, ano, centro de custo ou projeto), ano, empresa (inclusive "Cenários de
  todas as empresas"), centro de custo e teto de gastos (Todos, Sim, Não). A lista atualiza enquanto você digita e
  os filtros ficam guardados ao voltar para a tela; "Limpar" volta ao padrão.
- **Filtro avançado:** combine condições com qualquer campo do cenário (inclusive receita, despesa e resultado
  previstos, quantidade de contas com valor e datas) e salve o filtro só para você ou para todos.
- **Colunas:** escolha e reordene as colunas (código, cenário, ano, empresa, centro de custo, teto, resultado,
  receita, despesa, projeto, atividade, datas); vale só para você.
- **Prévia:** clique na linha para ver, ao lado da lista, a empresa, o centro de custo, o total previsto no ano, o
  resultado de cada mês e as maiores receitas e despesas. Duplo clique ou "Abrir cenário" abre o cadastro.
- **Mais ações** (▾ ao lado de "Ver" e no rodapé da prévia): Duplicar cenário, Atualizar contas do plano, Exportar
  a previsão (XLSX) e Excluir.
- **Exportar:** planilha (XLSX), CSV (com as colunas da sua grid) ou relatório em PDF, com todos os cenários dos
  filtros aplicados.
- **Excluir vários:** marque as caixas da primeira coluna e use "Excluir (n)". A exclusão é tudo ou nada.

## Cadastrar

Clique em "Novo cenário", preencha os dados e salve. O cenário recebe todas as contas ativas que entram no
resultado do plano financeiro, com os valores zerados, e a tela abre para você lançar a previsão.

| Campo | Para que serve |
|---|---|
| Descrição | Nome do cenário (até 100 caracteres), ex.: "Orçamento 2027 - loja". |
| Ano | Ano da previsão (padrão: o atual). |
| Empresa | Empresa do cenário. "Todas as empresas" só vale com centro de custo ou projeto. Com o parâmetro "Exigir empresa", vem a empresa do login. |
| Centro de custo | Opcional: previsão de um centro de custo. |
| Projeto e atividade | Aparecem com o módulo de projetos; a atividade precisa ser do projeto escolhido. |
| Teto de gastos | Marca o cenário como limite de gastos: as despesas previstas viram o teto do mês da empresa, centro de custo e projeto. Só vale com o parâmetro "Ativar teto de gastos" ligado. |

## Lançar a previsão

Na seção **Previsão mensal**, digite o valor de cada mês nas contas analíticas. As contas sintéticas (em destaque)
somam as analíticas abaixo delas: receita soma, despesa subtrai. No fim da grade aparecem os totais de receitas,
despesas e o resultado de cada mês e do ano.

- **Botão direito (ou toque longo no celular) num valor:** "Replicar para os meses seguintes", "Repetir o valor no
  ano" ou "Zerar a conta no ano".
- **Enter, ↑ e ↓** andam pela coluna do mês.
- **Buscar conta**, **Tipo de conta** (Ativo, Passivo, Resultado), **Mostrar só as contas com valor** e **Listar
  todas** (inclui as contas que não entram no resultado) ajudam a achar a conta.
- **Remover conta** (×): tira a conta do cenário. Ela volta zerada com "Atualizar contas do plano".
- **Salvar** grava os dados do cenário e só os meses que mudaram.

## Consultar e alterar

"Ver" mostra o cenário e a previsão sem edição; "Editar" abre para alterar. Em "Histórico de alterações" aparece
quem mudou o quê e quando, inclusive cada valor da previsão ("01.01.001 Venda no balcão - jan: 1.000,00 →
1.200,00").

## Pontos de atenção

- **Repetição:** sem teto, não pode haver dois cenários com a mesma empresa, ano e centro de custo (quando há centro
  de custo). Com teto, um por empresa, ano, centro de custo, projeto e atividade. A mensagem mostra o cenário que já
  existe.
- **Duplicar** copia todos os valores para o novo cenário, com a empresa e o ano escolhidos (o padrão é o ano
  seguinte).
- **Atualizar contas do plano** inclui as contas cadastradas depois do cenário; não muda os valores já lançados.
- **Excluir** apaga o cenário com a previsão de todos os meses e não tem volta.
- **Valor máximo** de um mês: 99.999.999,99.
- **Empresas:** você só vê os cenários das empresas liberadas para você (Colaboradores > Liberação de filial); os
  de "todas as empresas" aparecem para todos.
- **Parâmetros** (Parâmetros > Parâmetros do sistema, assunto "Financeiro: cenários e teto de gastos"): só contas de
  resultado na previsão, exigir empresa e ativar o teto de gastos.
- **Permissões** (Colaboradores > Permissões de Acesso > Aba Financeiro > Movimentação > 168 - Cenários): 01
  Consultar, 02 Novo (e Duplicar), 03 Alterar (inclui lançar a previsão, atualizar e remover contas), 04 Excluir e
  05 Relatórios (exportações). Sem a permissão, o botão continua na tela e mostra "Acesso Negado" com o caminho.

## No celular

A listagem mostra os filtros em duas colunas e a prévia em tela cheia. Na previsão, a coluna da conta fica fixa e
os meses rolam para o lado; o toque longo num valor abre o menu de replicar.
