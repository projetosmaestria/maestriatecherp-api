# Compras de clientes e Reativação de clientes

Decisões aprovadas em 23/11/2026 e regras implementadas (API, SAX Web, banco). Levantamento do desktop:
`_Shared/AlteraVendCli.pas/.dfm` (permissão 078 no desktop; 1012 no SAX Web), `u_consultaClientes.pas` e
`VENDAS/ExportClientes.pas` (477.01/477.02).

## Regra única de "compra" (decisão 1)

`utils/compras_cliente.js` é o único lugar com a regra. Usam ela: o catálogo de clientes
(`controllers/geral/cliente_filtros.js`), as Alterações dinâmicas (`controllers/geral/cliente_alteracao.js`) e o
dashboard (`controllers/vendas/clientes_reativacao.js`). Não copie a regra.

- Compra = nota de `cad_nf` com `CLI_FOR = 'C'`, não cancelada (`IFNULL(CANCELADA, 'N') <> 'S'`), de transação de
  saída (`transacoes.ENT_SAI = 'S'`, junção por `FILIAL` e `CODIGO`), pela `DATA_EMISSAO`, entre 1900-01-01 e hoje
  (data futura não conta).
- Conta também as saídas de transações sem "Gerar BI", como o "Exibir dados de faturamento" do desktop.
- Devolução não anula a compra nesta etapa.
- Empresas: só as notas das empresas liberadas ao usuário (`filiais.condicao`) e, quando a tela escolhe uma empresa,
  só as dela (empresa não liberada: 403). Supervisor e acesso restrito veem todas. Quem comprou só em empresa não
  liberada aparece como "sem compra nas suas empresas".
- `cad_clie.ULTIMA_COMPRA` passa a se chamar **"Última compra (cadastro)"**. O desktop grava essa data ao faturar:
  é a data do dia e não volta no cancelamento. Com `ATUALIZA_DATA_COMPRA_REDE_GRUPO`, a compra de um cliente atualiza
  toda a rede/grupo. A API web não atualiza essa data.

## Permissões (decisões 3 e 13)

- **477.01 – Consultar data da última compra** (desktop: sem ela, a coluna some). Sem ela, a data e os dias sem
  comprar ficam com cadeado nas colunas (valor `'-'`), e os filtros por essas datas não são aceitos (422). Vale para
  todos os usuários, menos supervisor e acesso restrito.
  - **Atenção:** antes desta tarefa a web mostrava a "Última compra" a todos que não eram vendedores. Na engepad
    ninguém tem a 477.01.
- **477.02 – Data da última compra de outros vendedores.** Vale para o vendedor (TIPO V) que vê clientes de outros
  vendedores (001.18). Sem ela, a data e os dias dos clientes dos outros ficam com cadeado, e os filtros por data não
  são aceitos. É a mesma regra de Aniversariantes, da prévia do cliente e das Alterações dinâmicas. Sem 001.18, o
  vendedor só vê os próprios clientes.
- **Quantidade de notas e valor comprado** seguem o desktop: não dependem da 477.
- **Prévia do cliente** (`GET /cliente/:id/resumo`) e **Relatório de clientes** (`GET /cliente/relatorio`): a
  "Última compra (cadastro)" segue a mesma regra (`compras.contexto` + `compras.veDataDo`). Sem permissão, a prévia
  mostra o bloco com cadeado e o caminho (477.01 ou 477.02) e o relatório traz `ultima_compra = null` com
  `ultima_compra_bloqueada = 'S'` ("sem permissão" na planilha e no PDF). A primeira compra continua aparecendo.
- **Dashboard:**
  - 394.01 para acessar. Na tela o menu continua visível; o aviso mostra o caminho.
  - 394.04 para os valores: sem ela, a API devolve `null` e a tela mostra o cadeado. A lista é ordenada pela
    quantidade de notas, para não revelar o valor.
  - A 394.01 libera as datas. Para os clientes de outros vendedores vale a 477.02, como acima.
  - Carteira por `cad_clie.VENDEDOR`: o vendedor sem 001.18 vê só os próprios clientes.
  - XKEYchat (1032.03) e Alterações dinâmicas (1012.01) são conferidos nas rotas deles.

## Catálogo de clientes (decisões 2, 3 e 6)

Campos novos, sempre juntos no filtro avançado (`CAMPOS`) e nas colunas (`COLUNAS`). A subconsulta só entra quando o
campo é usado.

| Chave | Filtro / coluna | Observação |
|---|---|---|
| `ultima_compra_nf` | Última compra (notas) | 477.01/477.02 |
| `dias_sem_comprar` | Dias sem comprar | 477.01/477.02; quem nunca comprou fica sem valor |
| `qtd_compras` | Quantidade de compras (notas) | |
| `valor_comprado` | Valor comprado (total das notas) | |
| `valor_comprado_12m` | Valor comprado nos últimos 12 meses | |

- `ultima_compra`, `primeira_compra` e `valor_ult_compra` passam a ter "(cadastro)" no rótulo.
- `campos(ctx)` e `colunas(ctx)` recebem `contexto(req)`, com as empresas e as permissões. Quem chama para consultar
  dados precisa passar o contexto. Sem ele, servem só para validar filtro salvo ou listar o catálogo.
- Filtros prontos pelas notas:
  - sem compra há mais de 90, 180 e 365 dias;
  - nunca comprou;
  - comprou nos últimos 30 dias.

  Só aparecem para quem pode filtrar pela data.

## Alterações dinâmicas (decisões 4 e 5)

**Filtro "Compras"** na barra:

- Opções:
  - Todos;
  - Nunca compraram;
  - Sem comprar há N dias (padrão 180);
  - Compraram nos últimos N dias (padrão 30);
  - Compraram a partir de uma data;
  - Não compraram a partir de uma data.
- É um select comum: com 6 opções, passa do limite do seletor segmentado.
- Entra no `sessionStorage`, no Limpar, na exportação (descrição da seleção) e no resumo dos filtros.
- "Não compraram a partir de" = compraram antes e nada desde a data. Quem nunca comprou fica de fora, como no
  desktop, mas sem os defeitos dele:
  - o desktop não tirava as notas canceladas nem as de entrada;
  - não respeitava a empresa;
  - se ninguém tivesse comprado, devolvia todos os clientes.
- Sem 477.01, ou sem 477.02 para o vendedor com 001.18, o select mostra o aviso e a API responde 422.

**Colunas novas** (opcionais na grid):

- "Dias sem comprar" (com cadeado);
- "Qtd. notas";
- "Total faturado".

**Vindos da Reativação:**

- Filtro `codigos` para os clientes selecionados.
- Filtro `reativacao` (JSON com os filtros do painel) para os filtrados.
- A etiqueta "Reativação de clientes: …" tem ×, a grid traz só esses clientes e o alcance já vem como "todos os
  filtrados". Continua valendo o limite de 500 por vez.

## Dashboard Reativação de clientes (decisões 7 a 12, 15 e 16)

`GET /clientes_reativacao`, `/lista` e `/opcoes`. Front em `Crm/Reactivation.php`, `views/crm/reactivation.php` e
`js/crm/reativacao.js`. Menu: CRM e BI > Vendas e Faturamento, logo depois de "Segmentação de clientes".

**Carteira:**

- Entram os clientes ativos no cadastro.
- O "cliente contato" (prospect) fica fora.
- Bloqueados só entram pelo filtro de situação: Ativos / Ativos e bloqueados / Só bloqueados.

**Situação pelos dias sem comprar:**

- ativo: até "Dias para cliente em risco" (padrão 90);
- em risco: até "Dias para cliente inativo" (padrão 180);
- inativo: acima disso;
- nunca comprou.

**Faixas fixas dos gráficos:** 0–30, 31–90, 91–180, 181–365, mais de 365 e nunca.

**Valor que deixou de comprar** (só dos inativos):

- média mensal × meses parado;
- média mensal = valor das notas nos 12 meses até a última compra ÷ meses de base. A base é 12, ou os meses desde a
  primeira compra se ela é mais recente;
- meses parado = dias sem comprar ÷ 30,44, **no máximo 12** (aprovado em 24/11/2026: sem o teto, um cliente parado
  há anos pesava demais);
- na engepad: R$ 620,7 mi para 1.084 inativos com o teto (eram R$ 1,14 bi sem ele).

**Reativados no período:** compraram de novo, nos últimos 30/90/180/365 dias (padrão 90), depois de mais que os dias
de inativo sem comprar.

**Evolução mensal:**

- No fim de cada um dos últimos 12 meses (o atual até hoje), cada cliente é classificado como ativo, em risco,
  inativo ou nunca.
- Na carteira do mês entra o cliente cadastrado até o fim do mês ou que já tinha comprado. A data de cadastro falta
  ou é posterior em muitas bases.

**Quebras dos inativos:**

- por vendedor da carteira, UF, cidade e rede/grupo;
- por segmento: atividade (`ATIV_EMPR`), atividade/CNAE principal (`cli_ativ`), mídia e campanha do CRM.

**Filtros do painel:**

- empresa (só as liberadas), vendedor, UF, cidade, rede/grupo, segmento, situação e filtro avançado de clientes;
- só na lista: faixa (padrão "em risco e inativos") e valor mínimo histórico. O valor histórico é o valor nos 12
  meses antes da última compra.

**Lista "Clientes para reativar":**

- Ordem padrão: valor histórico, ou quantidade de notas sem 394.04.
- Ações:
  - abrir o cliente e ver a prévia;
  - Mensagem pelo XKEYchat aos selecionados, com origem `reativacao` na fila;
  - Alteração dinâmica dos selecionados ou dos filtrados;
  - exportar em XLSX, CSV ou PDF. O PDF traz o resumo das faixas e a lista; acima de 1.000 clientes a exportação vai
    para o segundo plano.

**Cache:** o painel fica 3 minutos em cache (por banco, usuário, permissões e filtros); `atualizar=1` refaz.

## Parâmetros da empresa (decisão 17)

Assunto "CRM e BI: reativação de clientes" em `utils/parametros_catalogo.js`. Os dois parâmetros são só do SAX Web,
ficam em `empresa_parametros` e aparecem em Empresas > Parâmetros da empresa > Regras das telas:

- `reativacao_dias_risco`: padrão 90, de 1 a 3650;
- `reativacao_dias_inativo`: padrão 180, de 2 a 3650.

Se o risco não for menor que o inativo, a API usa os padrões.

O assunto mostra também o `ATUALIZA_DATA_COMPRA_REDE_GRUPO` (sistema), com a explicação de que os campos pelas notas
não dependem dele.

## Banco (decisão 14)

`scripts_banco/script_reativacao_clientes.sql` não altera nem apaga registros e é reexecutável. Ele cria:

- o índice `IDX_CADNF_CLIFOR_DATA` em `cad_nf (CLI_FOR, CODIGO_CLI_FOR, DATA_EMISSAO)`;
- as duas colunas de `empresa_parametros`.

Versão do desktop:

- arquivo `versao_sax/script_reativacao_clientes.sql`;
- 4.3.4.8 reservada, não gravada na `versao_script_sax`;
- testada duas vezes com `testar_script_desktop.sh`.

Aplicado no demo e na engepad locais em 23/11/2026.

### Tempos medidos na engepad local (1.413 clientes, 30.413 notas)

| Consulta | Tempo |
|---|---|
| Painel (`/clientes_reativacao`, sem cache) | 0,21–0,53 s (em cache: 0,01 s) |
| Lista, 25 linhas | 0,21 s |
| Lista com valor mínimo | 0,35–0,50 s (antes da troca por tabela derivada: 1,1 s) |
| Lista inteira (exportação) | 0,15 s |
| Alterações dinâmicas com "sem comprar há 180 dias" e as 3 colunas novas | 0,11 s |
| Clientes com as 5 colunas novas | 0,02 s |
| Clientes com o filtro avançado "Última compra (notas) há mais de 180 dias" | 0,10 s |

- O valor histórico por subconsulta correlacionada levava 1,28 s. Com a tabela derivada (máximo por cliente +
  junção), caiu para 0,07 s.
- Com o índice novo, o MySQL ainda escolhe o índice `CLI_FOR`: os tempos ficaram iguais na engepad, que é pequena. O
  ganho esperado é em bases com muitas notas por cliente.

## Pendências

- Devolução abatendo a compra e "criar atividade/follow-up" a partir da lista ficam para uma etapa própria.
- Post da wiki `saxweb-reativacao-de-clientes` e revisão dos posts de Clientes e Alterações dinâmicas: depois do
  commit.
