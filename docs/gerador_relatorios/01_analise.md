# Gerador de relatórios: revisão do banco e desenho das fontes

Data: 24/12/2026. Situação: **aprovada** (decisões na seção 10). Entregue: motor na API com a fonte Contas a receber.
Sem chamado: Melhoria interna.

O usuário monta o próprio relatório no SAX Web, sem SQL: escolhe o assunto, as colunas, os filtros, os grupos e os
totais, confere a prévia, salva e exporta.

## 1. Decisões já aprovadas (24/12/2026)

1. Quem monta é o usuário final, sem SQL. Um modo SQL, se existir, será só da equipe Xkey.
2. Não há cruzamento livre de tabelas: cada fonte já traz os vínculos prontos.
3. Seis fontes iniciais: pedidos, itens de pedidos, faturamento por item, contas a receber, contas a pagar e estoque.
4. Tela única "Meus relatórios", com atalho em cada módulo.

## 2. O que se aproveita

| Peça | Onde |
|---|---|
| Campos, tipos e operadores do filtro | `utils/filtro_avancado.js` e os `*_filtros.js` |
| Colunas com rótulo, tipo e permissão | `utils/colunas_grid.js` |
| Filtro salvo, próprio ou para todos | `controllers/geral/filtro_salvo.js` (modelo a seguir) |
| Empresas liberadas | `utils/filiais_usuario.js` |
| XLSX, CSV, PDF e segundo plano | `App\Libraries\Exportacao` e `Notificacoes`, no front |

Os catálogos guardam a expressão da coluna, mas não o `FROM` nem as regras de acesso, que ficam nos controllers.
O gerador precisa dessas duas partes.

## 3. As seis fontes

Uma linha do relatório sem agrupamento é sempre um registro do nível indicado.

| Fonte | Nível | Tabelas | Permissão da origem | Período obrigatório |
|---|---|---|---|---|
| Pedidos | pedido | `cad_orca` | 019.03 / 019.04 | cadastro, pedido ou previsão de entrega |
| Itens de pedidos | item | `pro_orca` + `cad_orca` | 026.01 | os mesmos do pedido |
| Faturamento por item | item da nota | `cad_nf` + `mvto_produtos` + `transacoes` | 321.01 | saída ou emissão |
| Contas a receber | título | `ct_receb` | 102.01 | vencimento, lançamento ou recebimento |
| Contas a pagar | título | `ct_pagar` | 115.01 | vencimento, lançamento ou pagamento |
| Estoque | produto no setor | `prod_setor` + `cad_prod` | 051.01 | não tem (posição atual) |

### Regras de acesso que cada fonte precisa repetir

| Fonte | Regras além da empresa liberada | Código atual |
|---|---|---|
| Pedidos | 019.09 (sem ela, só os do usuário como vendedor ou técnico) e setor, conforme parâmetro | `filtrosDaTela()` em `pedido_venda.js`; `visibilidade()` em `pedido_venda_parametros.js` |
| Itens de pedidos | empresa + 019.09 / 017.13 do colaborador (decisão A) | `condicoes()` em `pedidos_produto.js` |
| Faturamento por item | as do Gerenciador: empresa, vendedor, transação (033.36) e fornecedor (decisão A) | `vendas_custos_lucros.js`; `condicao()` em `faturamento_acoes.js` |
| Contas a receber | vendedor, departamento, origem (nota ou manual) e ocultar baixados | `acessoRecebimentos()` e `condicaoAcesso()` em `contas_receber.js` |
| Contas a pagar | origem (143.07 / 162.01) e lista de fornecedores do colaborador | `condicaoOrigem()` em `contas_pagar.js`; `fornecedor_colaborador.js` |
| Estoque | setores vinculados ao usuário | `lerFiltros()` em `movimentacao_estoque.js` |

O gerador chama essas funções, sem copiar a regra. As que hoje são internas ao controller passam a ser exportadas.
Custos continuam exigindo a 009.11.

### Estoque: posição atual, não a Planilha do estoque

A Planilha do estoque geral e a Movimentação calculam saldos em JavaScript, produto a produto, e não servem para
agrupar no banco. A fonte Estoque lê o saldo gravado em `prod_setor` (estoque, mínimo, local) com grupo, marca, setor e
empresa. Saldo em data passada, estoque real e reservas ficam nas telas atuais.

## 4. Revisão do banco

Medido na base local engepad (MySQL 5.6.51). Os números de outros clientes podem ser diferentes.

### Tamanho e vínculos

| Tabela | Linhas | Vínculos com problema |
|---|---|---|
| `cad_orca` | 2.859 | nenhum em cliente e vendedor |
| `pro_orca` | 9.610 | nenhum em pedido e produto |
| `cad_nf` | 30.413 | nenhum em transação, cliente e vendedor |
| `mvto_produtos` | 372.646 (60.869 de nota) | nenhum em nota e produto |
| `ct_receb` | 7.255 | nenhum em cliente e vendedor |
| `ct_pagar` | 49.389 | plano financeiro: 27 zerados e 11 órfãos |
| `prod_setor` | 221.735 | 22 com produto que não existe |

Os vínculos entram com `LEFT JOIN`, e o vazio aparece como "Sem plano financeiro", para o total sempre fechar.

### Índices

Já existem nas datas de período, nas empresas e nos vínculos usados pelas seis fontes. **Nenhum índice novo é
necessário** para começar.

### Tempo das consultas agrupadas

| Consulta | Tempo |
|---|---|
| Faturamento por mês e grupo, 1 ano | 0,09 s |
| Faturamento por mês e grupo, todo o histórico | 0,12 s |
| Itens de pedidos por vendedor e grupo | 0,08 s |
| Contas a pagar por fornecedor e mês, tudo | 0,38 s |
| Estoque por setor e grupo | 0,75 s |

São consultas simples, em máquina local e base pequena. Falta medir numa base grande antes de liberar.

### Valores que somariam errado

- **Pedido com itens:** somar o total do pedido na lista de itens dá R$ 1,80 bilhão, contra R$ 178 milhões corretos.
  Na fonte de itens, valores do pedido aparecem, mas não podem ser somados.
- **Títulos agrupados:** 226 a receber (R$ 405 mil) e 2.362 a pagar (R$ 1,7 milhão) já foram substituídos por outro
  título. Ficam fora por padrão, com opção para incluir.
- **Devoluções:** entram negativas no faturamento, com a regra de `devolucoes_bi.js`.
- **Percentuais:** são recalculados sobre os totais, nunca somados.
- **Datas inválidas:** há nota com emissão no ano 2502. O período obrigatório evita que apareça sem querer.

## 5. Tabelas novas

No banco `${DB_PREFIX}_principal`, InnoDB, utf8mb4. O desktop não lê nenhuma delas. O nome `relatorio` já é do desktop
(modelos FastReport, no banco público).

**`relatorio_personalizado`**

| Coluna | Tipo | Observação |
|---|---|---|
| `ID` | int, chave primária | |
| `NOME` | varchar(80) | único por usuário |
| `DESCRICAO` | varchar(250), aceita nulo | |
| `FONTE` | varchar(40) | chave da fonte na API |
| `DEFINICAO` | mediumtext | colunas, filtros, grupos, totais e ordem, em JSON |
| `COMPARTILHADO` | enum('N','S') | S = para todos |
| `ATIVO` | enum('S','N') | |
| `USUARIO_ID` | int | dono; validado na API, sem chave estrangeira entre bancos |
| `DATA_CADASTRO`, `DATA_ALTERACAO` | datetime | |

**`relatorio_personalizado_execucao`**: relatório (nulo se foi excluído ou não salvo), fonte, usuário, início, duração,
linhas, origem (`TELA`, `EXPORTACAO`, `AGENDAMENTO`) e situação (`CONCLUIDA`, `CANCELADA_POR_TEMPO`, `ERRO`). Serve para
achar relatório pesado. Registros com mais de 90 dias são apagados.

O agendamento terá tabela própria na etapa 3. A definição guarda chaves do catálogo, nunca SQL: campo desconhecido ou
sem permissão é recusado ao salvar e ao rodar.

## 6. Proteção do banco

O MySQL 5.6 não limita o tempo de uma consulta. Por isso:

1. Conexões separadas para relatórios, no máximo 2 por empresa, para não travar as telas.
2. Consulta acima de 60 segundos é cancelada com `KILL QUERY`, e o usuário recebe a orientação de reduzir o período.
3. Prévia com até 200 linhas; arquivo com até 50.000, em segundo plano acima de 1.000.
4. Período de até 24 meses. Até 30 colunas e 3 níveis de grupo.
5. Um relatório por vez para cada usuário.

## 7. Permissão

Código **1071 - Meus relatórios** (reservado no `saxweb-ia` em 24/12/2026; ao lado da 065 em cada módulo que a tem):
01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Exportar, 06 Compartilhar com todos, 07 Agendar envio (etapa 3).

Quem abre um relatório compartilhado vê só os dados que as próprias permissões liberam. Só o dono ou um supervisor
altera e exclui. O código entra também no `PERMISSOES.xml` e nos `.TRV` do desktop.

## 8. Telas

- **Meus relatórios** (`relatorios`): listagem no padrão, com filtro avançado, colunas, prévia e exportação.
- **Montagem**: uma página com fonte, colunas, filtros, grupos e totais, e a prévia dos dados ao lado (abaixo, no
  celular).
- **Execução**: pergunta os filtros marcados com "perguntar ao usar", mostra o resultado e exporta.

## 9. Etapas

1. Motor, seis fontes, tabelas, permissão, telas, testes, wiki e novidade.
2. Gráficos, modelos prontos e atalho nos módulos.
3. Envio agendado por e-mail e novas fontes.

Dentro da etapa 1, a primeira entrega é o motor com Contas a receber, que tem as regras de acesso mais completas. As
outras cinco fontes seguem o mesmo molde.

Teste obrigatório por fonte: o total do relatório tem de ser igual ao da tela de origem, com os mesmos filtros, para um
supervisor e para um usuário restrito.

## 10. Decisões (24/12/2026)

- **A. Permissão do colaborador em tudo.** No gerador vale sempre a permissão de quem abre o relatório, em todas as
  fontes, campos, filtros e ações, também onde a tela de origem é mais aberta (026 e 321). As telas atuais não mudam.
- **B. Aprovado** criar as tabelas, a permissão 1071 e os limites das seções 5 a 7.

## 11. O que já está na API

- Banco: `scripts_banco/script_relatorio_personalizado.sql` (engepad e demo locais).
- Rotas `/relatorios_personalizados` (`controllers/geral/relatorio_personalizado.js`): listagem com filtro avançado e
  colunas, assuntos, montagem, cadastro com auditoria e execução.
- Motor em `services/relatorios/`: `definicao.js` (validação), `consulta.js` (SQL), `execucao.js` (conexão própria, só
  leitura, cancelada pelo tempo limite) e `motor.js` (grupos, totais e linhas).
- Fonte nova: um arquivo em `services/relatorios/fontes/`, no contrato descrito em `fontes/index.js`. O `acesso(req)`
  usa a mesma função de visibilidade da tela de origem, nunca uma cópia dela.
- Um relatório privado só é visto pelo dono; o supervisor altera e exclui os compartilhados.
- Conferido no demo: quantidade e soma iguais às da tela Contas a receber, com e sem títulos agrupados, para supervisor,
  colaborador que só vê os próprios títulos e colaborador que vê os de todos.

### As seis fontes

| Fonte | Permissão | Regra de acesso (a mesma função da tela) |
|---|---|---|
| Contas a receber | 102.01 | seção 3 |
| Contas a pagar | 115.01 | `condicoesVisibilidade` de `contas_pagar.js`: fornecedores do colaborador, origem do título e aprovação |
| Pedidos de venda | 019.03 / 019.04 | `filtrosDaTela('pedidos')` de `pedido_venda.js`: origem, outros vendedores (019.09), empresas e setor |
| Itens de pedidos | 026.01 e a dos pedidos | a dos pedidos, mais restrita que a tela 026 |
| Faturamento por item | 321.01 | `condicao` de `faturamento_acoes.js` (033.17 e 033.36), mais restrita que a tela 321; o relatório avisa o limite |
| Estoque atual | 051.01 | empresas dos setores e `setoresDoUsuario` de `movimentacao_estoque.js` |

- Custo, lucro e margem (faturamento e estoque), e os filtros que os revelam, exigem a 009.11.
- Estoque não tem período (`datas: {}`): é a posição gravada agora, na unidade base.
- Percentual e preço médio usam `razao`: calculados sobre as somas de cada nível, nunca pela soma ou média das linhas.
- Impostos do faturamento só juntam `mvto_tributos` quando algum deles é usado (`precisa`).
- Conferido no demo (ano de 2026, supervisor e dois colaboradores): quantidades e somas iguais às das telas, e menores só
  onde a decisão A restringe mais. Diferença conhecida: o **valor do estoque** é calculado setor a setor, e a tela de
  movimentação abate o saldo negativo de um setor no de outro (demo: 3.739.612,08 no relatório, 3.728.455,54 na tela).

### Fontes do PPCP (24/12/2026)

Sem mudança no banco. As peças comuns ficam em `services/relatorios/fontes/producao.js`.

| Fonte | Permissão | Uma linha por |
|---|---|---|
| Ordens de produção | 424.01 | ordem (`producoes`) |
| Etapas da produção | 400.01 | operação da ordem (`operacao_producao`) |
| Apontamentos de produção | 400.01 | lançamento com produzido ou perdido (`apontamento_detalhe`) |

- **Acesso:** `condicao` de `utils/visibilidade_producao.js`, com `proprias`: empresas liberadas e, sem a 400.12, só as ordens do
  próprio usuário. O relatório avisa esse limite.
- **Banco:** as telas do PPCP citam as tabelas sem o banco, e o gerador roda no `_principal`; `comBanco()` põe o banco de produção
  nas expressões reaproveitadas. O teste recusa qualquer tabela sem banco.
- **Quantidade concluída:** a de `quantidadeEntrada()` do encerramento: o apontado na última etapa ou, sem apontamento, a
  quantidade da ordem encerrada. Na engepad, só 46 das 1.070 encerradas têm apontamento na última etapa.
- **Custo dos componentes:** custo × (utilizado + perdido), e sem o utilizado vale o previsto. Por unidade, divide pela quantidade
  que entra no estoque. Conferido com a prévia do encerramento nas ordens abertas. Exige a 009.11.
- **Tempos:** a diferença e o percentual usam só as etapas com tempo previsto e realizado.
- **Produzido por etapa:** a mesma peça conta em cada etapa por que passa. Para o que ficou pronto, use "Última etapa da ordem".
- **Última etapa:** vem da maior `PRIORIDADE` do apontamento, e não da `SEQUENCIA` da operação (diferem em 144 ordens da engepad).
  É resolvida de uma vez para todas as ordens; procurada ordem a ordem, como na tela, o relatório levava até 40 s.
- **Lançamento sem a ordem:** o desktop nem sempre grava `PRODUCAO` no lançamento; a ordem vem do código de barras da etapa.
- Ordem encerrada sem data de término fica fora do período pelo término. Vários pedidos na mesma ordem aparecem juntos.
- Fora desta etapa: consumo por componente, pausas e retrabalhos.
- Conferido no demo e na engepad local: quantidades e somas iguais às das telas Ordens de produção e Operações/Apontamentos.

### Ordem das linhas

As linhas saem na ordem escolhida e, no empate, pela data do período e pelo registro (`registro` da fonte). Sem isso o
banco devolvia as linhas em ordem diferente a cada consulta e a planilha não batia com a tela.

## 12. Telas do SAX Web

- `general/custom_reports` (`App\Controllers\General\Custom_reports`), com atalho no menu de Venda e Faturamento, Compra e
  Estoque e Financeiro. Listagem no padrão, montagem com prévia ao lado e página do relatório com as perguntas.
- O filtro da montagem é o filtro avançado das listagens, em modo `embutido` (`helpers/filtro_avancado.js`); as perguntas
  ao abrir usam o modo `fixo`, em que só os valores mudam.
- Exportação do relatório inteiro em XLSX (abas Linhas e Totais), CSV e PDF (até 5.000 linhas). Acima de 1.000 linhas,
  roda em segundo plano e o sino avisa.
- A permissão 1071 fica nas abas Venda e Faturamento, Contábil e Escrita e Financeiro (os módulos com a 065).
- Etapa seguinte: envio agendado (3, função 1071.07).

## 13. Modelos prontos e gráficos (etapa 2)

Sem mudança no banco: os modelos ficam no código e o gráfico, na definição do relatório.

- **Modelos** (`services/relatorios/modelos.js`, `GET /relatorios_personalizados/modelos`): 13 montagens que o usuário abre
  em "Novo relatório", ajusta e salva como dele. Valem as permissões de qualquer relatório; o modelo sem permissão aparece
  com cadeado e o caminho. Modelo novo: acrescente na lista; `test/relatorios/modelos.test.js` confere no catálogo da fonte.
- **Gráfico** (`definicao.grafico: { tipo, campo, funcao }`, `services/relatorios/grafico.js`): colunas, barras, linha ou
  pizza, com um ponto por grupo do primeiro nível e um dos totais do relatório. Os pontos saem dos subtotais completos,
  antes do corte da prévia.
- Até 20 pontos (6 na pizza, 92 em datas). O que passa vira "Outros" em soma e quantidade; nos outros cálculos ficam os
  maiores, com aviso. Em soma e quantidade, dia ou mês sem registro entra com zero.
- Pizza só com soma ou quantidade, e sem valores negativos (a tela avisa).
- No PDF o gráfico sai sempre em barras (o Dompdf não desenha os outros). XLSX e CSV levam só os números.
