# Retrabalhos — decisões (08/12/2026)

Substitui a planilha de retrabalhos da Amplisign (base `engepad`). A OS foi descartada (campos demais).
Recurso disponível para todas as empresas (controlado pela permissão), no módulo PPCP.

## Decisões aprovadas

1. Tela própria "Retrabalhos" (SAX Web, PPCP) + abertura pelo aplicativo + custos pela OP de retrabalho.
2. Classificações em cadastro próprio (`retrabalho_classificacao`), já com: Projetos, Expedição, Instalação, Transporte, Comercial, Produção.
3. Situações: `A` Aberto → `P` Em produção → `E` Enviado → `R` Resolvido.
4. Vínculo com **pedido ou OP** — um dos dois é obrigatório. Informada a OP, o pedido vem de `ped_prod` quando houver.
   A "OP" da planilha (ex.: `042.26.001-01`) é `cad_orca.ID_INTERNA` do pedido (não a OP do sistema): a busca de pedido aceita esse número.
5. Cliente, dealer (`cad_clie.REDE_GRUPO` → `${DB_PREFIX}_publico.redes_grupos`), cidade e UF **não são gravados**: vêm do pedido (ou da OP → pedido) na leitura.
6. Item/produto do retrabalho é registrado (produto do pedido ou da OP), para analisar por produto/subgrupo.
7. Abertura também pelo aplicativo (com fotos); `ORIGEM` = `W` web, `A` app, `I` importação.
8. Importação da planilha atual (XLSX): ID de origem guardado (`ID_ORIGEM`, ex.: `51V`), pedido casado por `ID_INTERNA`, classificação por nome, situação "Produção" → `P`. Simulação antes de gravar.
9. Custos: OP de retrabalho gerada (ou vinculada) a partir do registro; material = empenho da OP (`ajuste_empenho`: custo × quantidade utilizada, ou prevista se ainda não utilizada); horas = `apontamento.TEMPO_GASTO` da OP; mão de obra = horas × parâmetro da empresa "Custo da hora de retrabalho"; mais as despesas do retrabalho (frete, viagem, diária; pendentes e aprovadas — ver `despesas.md`; até 15/12/2026 era um campo único "Outros custos"). Total = soma.
10. Permissão **1048 - Retrabalhos** (era 1045; ver "Ajustes da etapa 1"): `.01` Consultar, `.02` Novo, `.03` Alterar, `.04` Excluir, `.05` Relatórios, `.06` Gerar OP de retrabalho, `.07` Importar planilha, `.08` Alterar situação (15/12/2026), `.09` Termo de entrega (15/12/2026), `.10` Lançar despesas e `.11` Aprovar despesas e gerar financeiro (15/12/2026, `despesas.md`).
11. Classificações usam a mesma permissão (1048.02/.03/.04 para gravar; consulta liberada para os modais).
12. Banco: tabelas novas `retrabalho`, `retrabalho_classificacao`, `retrabalho_anexo` em `${DB_PREFIX}_principal`; sem chave estrangeira nos vínculos com pedido/OP/produto (desktop grava 0), validados na API (422). Nenhuma tabela do desktop é alterada, exceto o que o parâmetro de custo/hora exigir (seguir o padrão do catálogo de parâmetros).

## Contrato da API (base `/retrabalho`)

| Método e rota | Uso |
|---|---|
| `GET /retrabalho` | Listagem no padrão (`start`/`length` ou `offset`/`limit`, padrão 50, `-1` = todos com 1048.05; `busca`; `ordem=<coluna>` + `direcao`, ou `ordem` em JSON `[{campo, ordem}]`), filtros `situacao`, `classificacao`, `dealer`, `cliente`, `pedido`, `op`, `origem`, `filial`, `ids`, `data_inicio`/`data_fim` (data da ocorrência; sem ela, abertura), `avancado`, `somente_total=1`, `colunas=a,b` |
| `GET /retrabalho/filtros` | Catálogos `CAMPOS` (filtro avançado) e `COLUNAS` (grid) + opções |
| `GET /retrabalho/analise` | Mesmos filtros da listagem → totais por classificação (com "Sem classificação"), situação, dealer, cliente, mês, produto/subgrupo, e custos somados |
| `GET /retrabalho/pedidos?busca=` | Busca de pedidos (número interno, código ou cliente; empresas liberadas; até 30) com a permissão do retrabalho (1048.02/.03), para o aplicativo não depender da 019.03 de pedidos de venda |
| `GET /retrabalho/vinculo?pedido=<codigo>` ou `?op=<codigo>` | Cliente, dealer, cidade, UF, ID_INTERNA, itens (produto, descrição) para preencher a tela |
| `GET /retrabalho/:id` | Registro completo (com dados derivados) |
| `GET /retrabalho/:id/resumo` | Prévia (painel lateral) |
| `GET /retrabalho/:id/custos` | `{ material, horas, custo_hora, mao_obra, despesas, despesas_pendentes, despesas_aprovadas, outros (= despesas), total, op_retrabalho }` |
| `POST /retrabalho` | Inclui (1048.02) |
| `PUT /retrabalho/:id` | Altera (1048.03) |
| `PUT /retrabalho/:id/situacao` | Muda só a situação (1048.08 Alterar situação) — usado pelo app e pela grid |
| `DELETE /retrabalho` (`ids` na query, `?ids=1,2`, ou no corpo) | Exclui selecionados, tudo ou nada (1048.04; 409 se tiver OP de retrabalho com movimento) |
| `POST /retrabalho/:id/gerar_op` | Gera OP de retrabalho pelo serviço oficial de OP (1048.06); `PUT` com `op_retrabalho` vincula uma existente |
| `GET /retrabalho/:id/engenharia` | Produto do retrabalho e subprodutos em todos os níveis, com `pode_op` e o motivo (1048.06), para escolher de qual item é a OP |
| `GET /retrabalho/:id/anexos`, `POST /retrabalho/:id/anexos`, `GET /retrabalho/anexo/:anexoId`, `DELETE /retrabalho/anexo/:anexoId` | Fotos/arquivos (até 5 MB) |
| `POST /retrabalho/importar` | `{ linhas: [...], simular: true|false }` → prévia com erros por linha / gravação (1048.07) |
| `GET/POST/PUT/DELETE /retrabalho_classificacao` | Cadastro das classificações (409 se em uso → inativar) |

Campos do corpo (`POST`/`PUT`): `pedido`, `op`, `produto`, `item`, `data_abertura`, `data_ocorrencia`, `data_resolucao`, `classificacao`, `descricao`, `situacao`, `op_retrabalho`, `id_origem`, `origem`, `anexos_novos` (`[{ nome, tipo, conteudo }]`, base64 ou data URL, só no `POST`).

## Ajustes da etapa 1 (08/12/2026, banco e API)

- **Permissão 1048 em vez de 1045**: a 1045 (e a 1046 e a 1047) já estavam gravadas em `permissoes_item`/`permissoes_funcoes` da engepad e do demo por outro ramo (Tarefas de projeto, Apontamento de horas e Custo e capacidade da equipe), ainda sem reserva em `saxweb-ia/registro/permissoes.md`. A 1048 foi reservada lá (próximo livre: 1049) e entrou no `PERMISSOES.xml` e na `PPCP-TREEVIEW.TRV` (depois da 1028).
- **Parâmetro "Custo da hora de retrabalho"**: coluna `retrabalho_custo_hora` em `principal.empresa_parametros` (tabela só do SAX Web, como as demais regras novas por empresa), no catálogo `utils/parametros_catalogo.js`, assunto "PPCP: retrabalhos" — aparece em Empresas > Parâmetros da empresa > Regras das telas e grava com 315.03. Zero = sem custo de mão de obra (`sem_custo_hora: true` em `/custos`).
- **`data_abertura`** pode vir no corpo (importação e registros antigos); sem ela, hoje. Nenhuma data pode ser futura. `data_resolucao` é preenchida com hoje ao passar para `R` sem data.
- **`pedido` numérico** é o código do pedido (`cad_orca.CODIGO`); texto é o número interno (`ID_INTERNA`). Na importação, quando o número não bate exato, vale o pedido cujo `ID_INTERNA` começa pelo número seguido de espaço (175 pedidos da engepad têm sufixo, ex.: `066.25.017-01 NF1368`), com aviso na linha.
- **OP de retrabalho não é ligada ao pedido** (`ped_prod`): o pedido já foi produzido e ligar mudaria a previsão de carregamento. Ela leva o lote `RET-<código do retrabalho>` e as observações com o pedido, o cliente e a classificação. `inicio` padrão = agora; `quantidade` padrão = 1; o corpo aceita `produto` (padrão o do retrabalho), `roteiro_id`, `componentes`, `operacoes`, `previsao`, `responsavel`, `setor_acabado`, `lote`. Gerada a OP, retrabalho "Aberto" passa a "Em produção". Uma OP só pode ser de retrabalho de um registro e não pode ser a própria OP original.
- **Exclusão bloqueada (409)** quando a OP de retrabalho está encerrada, tem apontamento iniciado ou com tempo, ou empenho utilizado/perdido; o caminho é marcar como resolvido.
- **Importação**: `atualizar: true` regrava as linhas cujo `ID_ORIGEM` já existe (sem ele, essas linhas são `ignorar`); colunas da planilha reconhecidas sem acento e sem diferença de maiúsculas (`ID`, `OP`/`PEDIDO`, `CLIENTE`, `DEALER`, `CIDADE`, `UF`, `DATA DE ABERTURA`, `DATA DA OCORRÊNCIA`, `CLASSIFICAÇÃO`, `DESCRIÇÃO DO PRODUTO`, `STATUS`); datas `dd/mm/aaaa`, `aaaa-mm-dd` ou número de série do Excel; cliente, dealer, cidade e UF diferentes do pedido geram aviso (vale o do pedido); pedido com um só item preenche item e produto. Até 5.000 linhas por chamada. A planilha (XLSX) é lida no front, que manda as linhas em JSON.
- **Anexos**: até 20 por retrabalho, 5 MB cada; fotos, vídeos, PDF, Word, Excel e texto. `POST /:id/anexos` aceita `anexos` ou `anexos_novos` e `origem` (`A` no aplicativo).
- **Classificações**: `GET /retrabalho_classificacao` sem permissão própria (modais e aplicativo); gravar com 1048.02/.03/.04; nome único sem diferença de maiúsculas e acentos (422); exclusão de classificação em uso → 409 (inativar).
- **Front (próxima etapa)**: incluir o grupo 1048 em `permissoes_grupos()` do `Permission_helper.php` e as tabelas `retrabalho` e `retrabalho_classificacao` em `App\Controllers\Param\UserLog::CADASTROS`; a tela `retrabalhos` já está em `TELAS` de `filtro_salvo.js` e `grid_preferencia.js`.
- **Alterar situação (1048.08, 15/12/2026, sem chamado)**: só quem tem a 1048.08 muda a situação (formulário, menu da grid, prévia e aplicativo; `PUT /:id/situacao` exige a 1048.08). Sem ela, o `POST` grava sempre Aberto (a situação enviada é ignorada) e o `PUT /:id` responde 403 se a situação mudar (os outros campos seguem a 1048.03). Ninguém recebeu a função no script (`script_retrabalho_situacao_permissao.sql`); supervisor e acesso restrito têm acesso total. Gerar a OP de retrabalho (1048.06) continua passando de Aberto para Em produção, e a importação (1048.07) grava a situação da planilha. `permissoes.situacao` vem em `GET /:id` e `/:id/resumo`.
- **OP de retrabalho só de um subproduto (22/12/2026, sem chamado)**: a janela "Gerar OP de retrabalho" mostra a engenharia (`com_prod`, até 10 níveis) e a OP sai de um único item: o produto do retrabalho (padrão) ou um subproduto dele. Só pode ter OP o item ativo com estrutura e roteiro (próprio ou do grupo); os outros aparecem com o motivo. `POST /:id/gerar_op` com `produto` fora da engenharia responde 422. O produto do retrabalho não muda (a análise por produto segue igual), continua uma OP por retrabalho, e o subproduto fica nas observações da OP e no histórico do retrabalho. Sem mudança no banco nem permissão nova.
