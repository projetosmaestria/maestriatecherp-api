# Gestão de projetos no SAX Web — levantamento e proposta

Data: 08/12/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: transformar o módulo Gerenciamento de Projetos (7) num módulo de gestão de projetos efetivo — tarefas com responsável, auxiliares e interessados; apontamento de horas nas atividades; histórico com imagens e informações; Gantt com controle de equipe; e os recursos usuais de planejamento, visualização, capacidade, colaboração e acompanhamento.

Fontes: `api/controllers/geral/projeto*.js`, `saxweb3.0` (rotas, menu do módulo 7, `project/*`, `financial/projects`, `financial/project_activities`), desktop `../newsax/Forms And Units/PROJETO` e `CRM` (tarefas), base local `engepad_*` (só leitura e contagens).

---

## 1. O que existe hoje

### 1.1 SAX Web (módulo 7)

| Menu | Tela | Situação |
|---|---|---|
| Tela inicial | `project/home` (carteira) | pronta (21/11/2026) |
| Cadastros > Projetos | `project/projects` → `Financial\Projects` (1023) | completa, padrão novo |
| Cadastros > Atividades | `project/project_activities` → `Financial\ProjectActivities` (1033) | completa, padrão novo |
| Consultas > Resumo dos projetos | `project/projects_summary` | pronta |
| Consultas > Painel do projeto | `project/project_panel` | pronto (financeiro, vendas, OPs, comissões, previsto × realizado por atividade) |

**O módulo é financeiro-comercial, não de execução**: mede quanto o projeto vendeu, recebeu e gastou. Não há quem faz o quê, quando, quanto tempo levou, nem o que aconteceu no caminho.

### 1.2 Banco

| Tabela | Uso hoje | engepad |
|---|---|---|
| `publico.projeto` | cabeçalho: responsável (`LIG_ID_RESPONSAVEL`), cliente, status, prazos estimado/real, esforço/custo/receita estimado e real (digitados), textos | 1.291 projetos (103 com responsável, 212 com prazo final) — a maioria usada como **obra/centro de custo** |
| `publico.projeto_interessado` | colaboradores interessados **no projeto** | 1.321 |
| `publico.projeto_atividades` | "atividade" = **pacote financeiro**: ligado a contas a pagar/receber, orçamentos, compras, rateios, comissões, repasse, ProJuris (`DEB_CRE`, honorário). Esforço em `TIME` (máx. 838 h) | 9 (em 3 projetos) |
| `publico.projeto_cadatividade` | tipos de atividade | 2 |
| `projeto` não tem empresa (filial) | — | — |

**O que falta na atividade para ser tarefa**: responsável, auxiliares, interessados, situação (a fazer/andamento/concluída), prioridade, % concluído, ordem, hierarquia (subtarefa), dependência, marco, anexos, comentários, apontamento. Limites: `projeto.ESFOR_REAL` é `decimal(5,2)` (máx. 999,99 h) e `projeto_atividades.ESFORCO_REAL` é `TIME` (máx. 838 h) — não comportam a soma de apontamentos de um projeto médio.

### 1.3 Desktop: tarefas do CRM (fora de projetos)

O desktop tem um conjunto de tarefas no CRM que serve de referência de regras, **sem ligação com projeto** (`uEnumRelativoTarefa.pas`: GERAL, CAMPANHA, OPORTUNIDADE, PRODUTO, RECEBIMENTO, PAGAMENTO, LEAD, CONTRATO, ORDEM SERVIÇO, PEDIDO, ORÇAMENTO, CONTRATO_EDITORA):

| Tabela (`principal`) | Para quê |
|---|---|
| `crm_tarefa` | tarefa: **um** colaborador, assunto, vencimento, descrição, tipo, departamento, `TEMPO_PREVISTO char(5)`, situação de aprovação (`RECEBER/RECEBIDA/APROVACAO/APROVADA/REJEITADA`) |
| `crm_lotes_tarefa` + `lote_tarefa_envolvidos` | lote (conjunto) de tarefas com responsável, envolvidos, prazos e **modelo** (`MODELO`, `PREVISAO_DIAS_MODELO`) |
| `apontamento_tarefa` / `apontamento_automatico_tarefa` | apontamento de horas (início/fim, observação) e cronômetro |
| `crm_tarefa_informacao` | "informações" (histórico de texto por usuário e data) |
| `crm_historico_situacao_tarefa` | histórico de situação |
| `tipo_tarefa`, `configuracao_notificacao_tarefa` | tipos e avisos |

Na engepad todas estão vazias. Nada disso existe na web ou na API.

### 1.4 Peças do SAX Web que podem ser reaproveitadas

| Necessidade | Peça existente |
|---|---|
| Avisos | sino + `utils/notificacao.js` (`notificacao.criar`) |
| Histórico de alterações | `utils/auditoria.js` + `helpers/historico.js` |
| Prévia, colunas, filtro avançado, exportação | helpers do padrão de telas |
| Kanban | `ppcp/operations_panel/utils/kanban.js` |
| Calendário | plugin `fullcalendar` (usado em `general/agenda`) |
| Upload de arquivos/imagens | `dropzone`, `ekko-lightbox`, padrão de anexos (`anexos_cliente`, laudo da OS com fotos) |
| Gráficos | `chart.js` (painel do projeto) |
| Apontamento com cronômetro | PPCP (`operacoes_apontamento.js`, `apontamento_lote.js`) |
| Link público com token | cotação de compra ao fornecedor |
| Celular | app Flutter (`saxweb-aplicativo`) |

Não há Gantt, custo/hora do colaborador (`cad_vend` não tem), capacidade (jornada) nem feriados gerais (só `financeiro.feriado_bancario` e `pedagogico.feriado`).

---

## 2. O que precisa mudar

### 2.1 Estrutura do projeto (planejamento)

- **Hierarquia**: Projeto → Atividade (fase / pacote, a que já existe, com o financeiro) → Tarefa → Subtarefa (até 3 níveis) + **marcos** (tarefa de duração zero).
- Tarefa com: título, descrição, atividade (opcional), tarefa-mãe, **responsável** (1), **auxiliares** (N, com horas alocadas), **interessados** (N, só acompanham e recebem avisos), prioridade (baixa/normal/alta/urgente), situação (a fazer, em andamento, impedida, em revisão, concluída, cancelada), início/fim previstos, início/fim reais, horas previstas, % concluído (manual ou pelas subtarefas/horas), ordem, etiquetas.
- **Dependências** entre tarefas: término→início (padrão), início→início, término→término, com defasagem em dias; ao mudar a data de uma, as sucessoras se deslocam (com confirmação); ciclo bloqueado (422). Tarefa com predecessora aberta fica "aguardando" e avisa o responsável quando é liberada.
- **Modelos**: projeto marcado como modelo; "Novo projeto a partir do modelo" copia atividades, tarefas, dependências, papéis e prazos relativos (dias a partir do início), sem financeiro. Substitui o conceito de lote-modelo do CRM.
- **Linha de base** (baseline): foto dos prazos ao aprovar o plano, para comparar previsto original × atual no Gantt e nos relatórios.
- Projeto: acrescentar **gerente** (o `LIG_ID_RESPONSAVEL` atual já serve), **equipe do projeto** (os interessados atuais ganham papel: membro/interessado) e regra de **visibilidade** (quem não participa vê ou não vê o projeto — decisão 6).

### 2.2 Tarefas: responsável, auxiliares e interessados

| Papel | Pode | Recebe aviso |
|---|---|---|
| Responsável | alterar a tarefa, mudar situação, apontar horas, concluir | atribuição, comentário, menção, prazo, liberação por dependência |
| Auxiliar | apontar horas, comentar, anexar, mudar situação (decisão 8) | atribuição, menção, prazo |
| Interessado | ver, comentar, anexar | mudança de situação, conclusão, menção |
| Gerente do projeto / supervisor | tudo no projeto | resumo de atrasos |

"Minhas tarefas": tela pessoal com tudo em que o usuário é responsável ou auxiliar (de todos os projetos), por prazo, com filtro de situação e cronômetro.

### 2.3 Apontamento de horas

- Lançamento por **tarefa** (e por consequência atividade e projeto); permitir apontar direto na atividade quando o projeto não usa tarefas (decisão 4).
- Formas: manual (data, início/fim ou duração, descrição), **cronômetro** (iniciar/pausar/parar, um ativo por pessoa, como no PPCP) e **timesheet semanal** (grade pessoa × dia × tarefa).
- Campos: colaborador, data, início, fim, minutos, descrição do que foi feito, faturável S/N, custo/hora vigente (copiado na hora do lançamento), origem (web/app/cronômetro), situação (lançado/aprovado/rejeitado) e quem aprovou.
- Regras: sem sobreposição de horários da mesma pessoa; limite diário configurável; **fechamento de período** (mês fechado não aceita lançamento nem alteração, só com permissão de reabrir); lançar para outro colaborador só com permissão.
- Resultado: horas realizadas e **custo de mão de obra** por tarefa/atividade/projeto, somados ao realizado do painel do projeto (hoje só contas a pagar/receber) — previsto × realizado de horas e de custo.
- **Custo/hora do colaborador** com vigência (tabela própria, permissão para ver custo) e **capacidade** (horas por dia/semana, ausências e feriados).

### 2.4 Histórico com imagens e informações (colaboração)

- Cada tarefa (e atividade) tem uma **linha do tempo**: comentários com texto formatado simples, **@menções** (avisam pelo sino), **imagens e arquivos** (várias por registro, miniatura, abrir em tela cheia, foto pelo celular), e os eventos automáticos (criada, situação mudou, responsável trocado, prazo alterado, horas apontadas, dependência liberada).
- Comentário editável/apagável só pelo autor por um tempo (decisão 10), com "editado"; a auditoria (`log_alteracao`) continua registrando os campos.
- Arquivos gravados **fora do banco** (pasta da empresa no servidor da API, nome aleatório, download só autenticado e com acesso ao projeto) — o banco é compartilhado com o desktop e já sofre com blobs.
- Notificações: atribuição, menção, comentário em tarefa que acompanho, prazo em 1 dia / vencido (rotina agendada), tarefa liberada, horas rejeitadas. Preferência por usuário (sino; e-mail/XKEYchat numa etapa posterior).

### 2.5 Visualizações (mesma informação, vários formatos)

Uma tela de trabalho do projeto (`project/workspace/:id`), com seletor segmentado de visão:

| Visão | Conteúdo |
|---|---|
| **Lista** | árvore atividade → tarefa → subtarefa, colunas escolhidas, edição rápida, filtro avançado |
| **Kanban** | colunas por situação, arrastar muda a situação (com permissão), cartão com responsável, prazo, prioridade, horas |
| **Gantt** | barras por tarefa, marcos, dependências (setas), hoje, linha de base, arrastar/esticar datas, % concluído, caminho crítico |
| **Gantt por equipe** | uma linha por colaborador com as tarefas dele no tempo, carga por dia (cor: livre / cheio / sobrecarregado), conflitos e ausências — o "controle de equipe" |
| **Calendário** | prazos e marcos por mês/semana (fullcalendar) |
| **Linha do tempo** | histórico do projeto (comentários, anexos, mudanças) |

Fora do projeto: **Minhas tarefas**, **Minhas horas** (timesheet), **Carga de trabalho** (pessoa × semana, todos os projetos) e **Portfólio** (tela inicial ampliada).

Gantt: recomendação de **componente próprio** em `helpers/gantt.js` (SVG, sem bundler, textos em pt-BR), porque a visão por equipe (agrupar por pessoa com carga), linha de base e caminho crítico não vêm prontos em bibliotecas leves; alternativa: Frappe Gantt (MIT) para a visão por tarefa e componente próprio só para a equipe. Bibliotecas completas (DHTMLX, Bryntum) têm licença comercial/GPL.

### 2.6 Recursos e capacidade

- Capacidade = jornada do colaborador − ausências − feriados; carga = horas alocadas das tarefas (distribuídas nos dias úteis do prazo) e horas apontadas.
- Indicadores: % de ocupação por pessoa e semana; sobrecarregados (> 100%) e ociosos (< 50%); sugestão de redistribuição na visão de equipe.
- Orçamento do projeto: o planejamento atual (custo/receita estimados) + custo de mão de obra previsto (horas previstas × custo/hora) × realizado (apontado + contas a pagar).

### 2.7 Acompanhamento e relatórios

- **Painel do projeto** ampliado: % físico (tarefas/horas) × % financeiro, atrasos (tarefas vencidas, marcos perdidos), **burndown** (horas restantes por dia, calculado pelas datas de conclusão e pelo histórico de situação, sem foto diária), horas previstas × realizadas por atividade e por pessoa, desvio da linha de base.
- **Portfólio / PMO** (tela inicial): todos os projetos com saúde (no prazo / atenção / atrasado), % físico e financeiro, próximo marco, gerente, horas do mês, ordenáveis e filtráveis.
- Relatório do projeto em PDF (pendência da etapa anterior) com cronograma, equipe, horas e financeiro; exportação das listas (padrão).

### 2.8 Portal do cliente e convidados

- Link público com token por projeto (como a cotação ao fornecedor): cliente vê marcos, % concluído, tarefas marcadas como "visíveis ao cliente", arquivos liberados, e pode comentar/aprovar entregas. Sem login no SAX; expira e pode ser revogado. Etapa final.

### 2.9 Aplicativo (celular)

Minhas tarefas, cronômetro e apontamento, foto/arquivo direto da câmera na tarefa (útil em obra), comentários e avisos por push. Post `saxapp-` próprio.

---

## 3. Banco (proposta, tudo tabela nova no `publico`, ao lado de `projeto`)

| Tabela | Principais campos |
|---|---|
| `projeto_tarefa` | `ID`, `PROJETO_ID`, `ATIVIDADE_ID` (null), `PAI_ID` (null), `TIPO` (T tarefa / M marco), `TITULO`, `DESCRICAO`, `RESPONSAVEL_ID`, `PRIORIDADE`, `SITUACAO`, `ORDEM`, `INICIO_PREVISTO`, `FIM_PREVISTO`, `INICIO_REAL`, `FIM_REAL`, `HORAS_PREVISTAS decimal(9,2)`, `PERCENTUAL`, `VISIVEL_CLIENTE`, `USUARIO_ID`, `DATA_CADASTRO`, `DATA_ALTERACAO`, `VERSAO` (edição simultânea) |
| `projeto_tarefa_pessoa` | `TAREFA_ID`, `COLABORADOR_ID`, `PAPEL` (A auxiliar / I interessado), `HORAS_ALOCADAS`; único (tarefa, colaborador) |
| `projeto_tarefa_dependencia` | `TAREFA_ID`, `PREDECESSORA_ID`, `TIPO` (TI/II/TT/IT), `DEFASAGEM_DIAS`; único (tarefa, predecessora) |
| `projeto_apontamento` | `ID`, `PROJETO_ID`, `ATIVIDADE_ID`, `TAREFA_ID`, `COLABORADOR_ID`, `DATA`, `INICIO`, `FIM`, `MINUTOS`, `DESCRICAO`, `FATURAVEL`, `CUSTO_HORA`, `ORIGEM`, `SITUACAO`, `APROVADOR_ID`, `DATA_APROVACAO`, `USUARIO_ID`, `DATA_CADASTRO`; índices por colaborador+data e por tarefa |
| `projeto_cronometro` | um ativo por colaborador: `COLABORADOR_ID` (único), `TAREFA_ID`, `INICIO` |
| `projeto_registro` | linha do tempo: `ID`, `PROJETO_ID`, `ATIVIDADE_ID`, `TAREFA_ID`, `TIPO` (comentario/evento), `TEXTO`, `DADOS` (json do evento), `USUARIO_ID`, `DATA_HORA`, `EDITADO_EM` |
| `projeto_registro_mencao` | `REGISTRO_ID`, `COLABORADOR_ID` |
| `projeto_anexo` | `REGISTRO_ID`, `NOME`, `MIME`, `TAMANHO`, `CAMINHO`, `MINIATURA`, `VISIVEL_CLIENTE` |
| `projeto_linha_base` | `PROJETO_ID`, `NUMERO`, `DATA`, `USUARIO_ID` + `projeto_linha_base_tarefa` (prazos e horas de cada tarefa) |
| `colaborador_custo_hora` | `COLABORADOR_ID`, `VIGENCIA_INICIO`, `CUSTO_HORA` |
| `colaborador_capacidade` / `colaborador_ausencia` | jornada por dia da semana; férias/folgas; feriados num cadastro geral (`feriado` novo ou reaproveitado) |
| `projeto_periodo_fechado` | mês fechado para apontamento |
| `projeto_acesso_externo` | token, validade, projeto, quem criou (portal) |

Alterações em tabelas do desktop (mínimas): `projeto.MODELO enum('S','N') default 'N'` e, se aprovado, `projeto.VISIBILIDADE`. Impacto no desktop: colunas com valor padrão, sem efeito nas telas; script com `${DB_PREFIX}` e versão na `versao_script_sax`.

Esforço/custo real: **calculados** dos apontamentos na API (não gravados em `ESFOR_REAL`/`ESFORCO_REAL`, que estouram com somas grandes) — decisão 12.

Sem chave estrangeira para `cad_vend`/`projeto` (o desktop grava 0 como "sem vínculo"); a API valida os códigos (422). Chaves estrangeiras só entre as tabelas novas (`ON DELETE CASCADE` de tarefa para pessoas, dependências, registros).

---

## 4. Permissões (faixa 1000+, reservar em `saxweb-ia/registro/permissoes.md`)

| Código | Item | Funções |
|---|---|---|
| 1023 | Projetos (existente) | + .06 Modelos de projeto, .07 Linha de base, .08 Portal do cliente |
| novo | Tarefas de projeto | .01 Consultar, .02 Incluir, .03 Alterar, .04 Excluir, .05 Relatórios, .06 Alterar tarefas de outros, .07 Ver todos os projetos |
| novo | Apontamento de horas | .01 Lançar as próprias, .02 Lançar para outros, .03 Aprovar, .04 Ver custo, .05 Reabrir período, .06 Relatórios |
| novo | Custo e capacidade da equipe | .01 Consultar, .03 Alterar |

Entram no `PERMISSOES.xml` e no `PROJETOS-TREEVIEW.TRV` do desktop.

---

## 5. Etapas sugeridas

| Etapa | Entrega | Depende de |
|---|---|---|
| 1 | Banco + API de tarefas (hierarquia, papéis, dependências, marcos, situação), permissões, auditoria; **Lista** do projeto e formulário da tarefa; **Minhas tarefas**; avisos de atribuição | decisões 1–8 |
| 2 | **Linha do tempo**: comentários, menções, imagens/arquivos, eventos automáticos, avisos | 1 |
| 3 | **Apontamento de horas**: manual, cronômetro, timesheet semanal, aprovação, fechamento, custo/hora, custo de mão de obra no painel | 1 |
| 4 | **Gantt** (tarefas, dependências, arrastar, marcos, linha de base, caminho crítico) e **Gantt por equipe** com carga | 1, 3 (capacidade) |
| 5 | **Kanban**, **Calendário**, **Carga de trabalho**, **Modelos de projeto** | 1 |
| 6 | Painel ampliado (físico × financeiro, burndown, atrasos), **Portfólio/PMO**, relatório PDF do projeto | 3, 4 |
| 7 | **Aplicativo** (minhas tarefas, cronômetro, fotos) e **portal do cliente** | 2, 3 |

Cada etapa com wiki, novidade, artefato, `tests/telas/rotas.js` e demo (`demo/dados/projetos.js` ampliado com equipe, tarefas, horas e anexos fictícios).

---

## 6. Decisões para aprovar

| # | Pergunta | Recomendação |
|---|---|---|
| 1 | Tarefa é tabela nova ou estende `projeto_atividades`? | **Tabela nova**; a atividade continua sendo a fase/pacote financeiro (já ligada a contas, orçamentos, compras, ProJuris) |
| 2 | Reaproveitar `crm_tarefa` (desktop) com relativo "PROJETO"? | **Não**: um colaborador só, situação de aprovação, `TEMPO_PREVISTO char(5)`, chaves estrangeiras rígidas; mudar o enum afeta o desktop. Usar só como referência de regras |
| 3 | Nome na tela: manter "Atividades" ou chamar de "Fases" no módulo 7? | Manter **"Atividades"** (é o nome nas contas a pagar/receber e orçamentos); tarefas aparecem dentro delas |
| 4 | Apontar horas só em tarefa, ou também direto na atividade? | **Os dois** (tarefa opcional), para projetos simples |
| 5 | Situações da tarefa fixas ou cadastráveis? | **Fixas** (a fazer, em andamento, impedida, em revisão, concluída, cancelada); colunas do Kanban seguem elas |
| 6 | Quem vê um projeto? | Todos com 1023.01 veem a lista; tarefas/horas/anexos só equipe, gerente, supervisor e quem tem ".07 Ver todos" |
| 7 | % concluído | Calculado: subtarefas (média ponderada por horas previstas); manual só em tarefa sem filhas |
| 8 | Auxiliar pode mudar a situação da tarefa? | Sim, menos concluir/cancelar (só responsável e gerente) |
| 9 | Arquivos: banco ou disco? | **Disco** no servidor da API (pasta da empresa), download autenticado; limite 20 MB por arquivo, imagens reduzidas com miniatura |
| 10 | Edição de comentário | Autor edita/apaga por 24 h; depois, só gerente/supervisor apaga; sempre com "editado" |
| 11 | Aprovação de horas obrigatória? | **Parâmetro** (por empresa/sistema): sem aprovação por padrão |
| 12 | Esforço/custo real do projeto | **Calculado** dos apontamentos (+ contas a pagar), sem gravar em `ESFOR_REAL`/`ESFORCO_REAL` (estouram); o desktop continua mostrando o que foi digitado |
| 13 | Custo/hora | Tabela com vigência; quem não tem "Ver custo" vê só horas |
| 14 | Capacidade e feriados | Jornada por colaborador + ausências + cadastro de feriados geral (novo) |
| 15 | Gantt | **Componente próprio** (`helpers/gantt.js`, SVG); Frappe Gantt como alternativa para a visão por tarefa |
| 16 | Arrastar no Gantt desloca as sucessoras? | Sim, com prévia das tarefas afetadas e confirmação |
| 17 | Modelos | Projeto com `MODELO = 'S'`, fora das listagens normais; prazos relativos ao início |
| 18 | Portal do cliente | Última etapa, link com token, só leitura + comentário/aprovação |
| 19 | Notificações | Sino agora; e-mail/XKEYchat/push depois, com preferência por usuário |
| 20 | Permissões | 3 códigos novos (tarefas, apontamento, custo/capacidade) + funções novas em 1023 |
| 21 | Base de referência para medir uso | engepad local mostra uso só como obra (9 atividades); medir as bases que usam projetos de verdade (ex.: estefani com ProJuris) antes da etapa 1 |
