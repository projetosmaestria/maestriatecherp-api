# Gestão de projetos — decisões aprovadas e etapa 1 (tarefas)

Data: 08/12/2026. Levantamento e proposta em [gestao_projetos_levantamento.md](gestao_projetos_levantamento.md).
Sem chamado (melhoria interna). **As 21 recomendações do levantamento foram aprovadas como estão**; o trabalho segue em
7 etapas, uma por entrega.

## Decisões aprovadas (resumo)

| # | Decisão |
|---|---|
| 1 | Tarefa é **tabela nova** (`publico.projeto_tarefa`); a atividade (`projeto_atividades`) continua sendo a fase/pacote financeiro |
| 2 | `crm_tarefa` do desktop não é reaproveitada (só referência de regras) |
| 3 | O nome continua **"Atividades"**; as tarefas ficam dentro delas (a atividade é opcional na tarefa) |
| 4 | Horas apontadas na tarefa ou direto na atividade (etapa 3) |
| 5 | Situações **fixas**: A a fazer, E em andamento, I impedida, R em revisão, C concluída, X cancelada |
| 6 | Quem vê: quem tem 1045.07 (ou supervisor / acesso restrito) vê todos os projetos; os demais, só os projetos de que participam (responsável do projeto, interessado do projeto, ou responsável, auxiliar, interessado ou criador de alguma tarefa). Fora disso a tarefa responde 404 |
| 7 | % concluído calculado das subtarefas (média ponderada pelas horas previstas); manual só em tarefa sem subtarefas |
| 8 | Auxiliar muda a situação, menos concluir e cancelar (responsável, criador e responsável do projeto) |
| 9 | Arquivos em disco no servidor da API, download autenticado, até 20 MB, miniatura das imagens (etapa 2) |
| 10 | Comentário: o autor edita/apaga por 24 h; depois só o responsável do projeto ou o supervisor apaga; sempre "editado" (etapa 2) |
| 11 | Aprovação de horas por parâmetro, sem aprovação por padrão (etapa 3) |
| 12 | Esforço/custo real calculado dos apontamentos, sem gravar em `ESFOR_REAL`/`ESFORCO_REAL` (etapa 3) |
| 13 | Custo/hora com vigência; sem "Ver custo" só aparecem horas (etapa 3) |
| 14 | Capacidade: jornada por colaborador + ausências + feriados (etapas 4–5) |
| 15 | Gantt com componente próprio (`helpers/gantt.js`, SVG) (etapa 4) |
| 16 | Arrastar no Gantt desloca as sucessoras com prévia e confirmação (etapa 4) |
| 17 | Modelos: projeto com `MODELO = 'S'`, prazos relativos ao início (etapa 5) |
| 18 | Portal do cliente na última etapa, link com token (etapa 7) |
| 19 | Avisos pelo sino agora; e-mail/XKEYchat/push depois |
| 20 | Permissões: 1045 Tarefas de projeto, 1046 Apontamento de horas, 1047 Custo e capacidade da equipe + 1023.06–.08 |
| 21 | Uso real medido nas bases que usam projetos antes de cada etapa |

## Etapa 1 — tarefas, Lista e Minhas tarefas

**Banco** (`scripts_banco/script_projetos_tarefas.sql`, só tabelas novas no `publico`, chaves estrangeiras só entre elas):
`projeto_tarefa` (projeto, atividade, tarefa-mãe, tipo T/M, título, descrição, responsável, prioridade 1–4, situação,
ordem, previsto/real, horas previstas, %, visível ao cliente, versão), `projeto_tarefa_pessoa` (A auxiliar com horas
alocadas, I interessado), `projeto_tarefa_dependencia` (TI, II, TT, IT, defasagem de -365 a 365 dias) e
`projeto_registro` (linha do tempo; a etapa 2 acrescenta os comentários). Permissões 1045–1047 e 1023.06–.08 no
catálogo (`permissoes_item`/`permissoes_funcoes`), ao lado do item 408 do menu de Projetos.

**Regras** (API `controllers/geral/projeto_tarefa.js`):

- Até 3 níveis (tarefa → subtarefa → subtarefa da subtarefa). A subtarefa herda o projeto e a atividade da mãe.
- Marco (`TIPO = 'M'`): um dia só (a data é o fim previsto), sem horas, 0% ou 100%, sem subtarefas.
- Tarefa-mãe: previsto, horas e % calculados das subtarefas (as canceladas não entram no %); não conclui com subtarefa aberta;
  quando uma subtarefa começa, a mãe passa a "em andamento".
- Situação: em andamento preenche o início real; concluída preenche o fim real e 100%; ao reabrir, o fim real que veio
  da conclusão sai. Datas reais não podem ser futuras.
- Dependências só no mesmo projeto, sem ciclo e sem ligar a tarefa à sua mãe ou às suas subtarefas. A tarefa com
  predecessora aberta mostra "Aguardando"; quando a última termina, o responsável recebe "Tarefa liberada".
- Avisos no sino: responsável, auxiliar e interessado novos; tarefa liberada.
- Gravação simultânea: a alteração manda a versão lida; outra gravação no meio responde 409.
- Remoção dos selecionados tudo ou nada; as subtarefas vão junto.
- Log de auditoria (`projeto_tarefa`) e linha do tempo (`projeto_registro`).

**Permissões 1045** (Gerenciamento de Projeto > Cadastro > 1045 - Tarefas de projeto): .01 Consultar, .02 Incluir,
.03 Alterar (as tarefas em que é responsável, auxiliar, criador ou do projeto de que é responsável), .04 Excluir,
.05 Relatórios, .06 Alterar tarefas de outros, .07 Ver todos os projetos.

**Telas**: Projetos > Tarefas > Minhas tarefas (`project/my_tasks`, filtro "Meu papel") e Tarefas dos projetos
(`project/tasks`), com filtros na barra (projeto, responsável, situação — abertas por padrão —, prazo, prioridade),
filtro avançado, colunas, exportação, prévia lateral e "Mais ações" (situação, nova subtarefa, subir/descer, atalhos do
projeto); formulário único em `project/tasks/{create,edit,view}` com pessoas, prazos, situação, dependências,
subtarefas, linha do tempo e histórico.

**Desktop**: só o catálogo de permissões (`PERMISSOES.xml` e `PROJETOS-TREEVIEW.TRV`); o desktop não usa as tabelas
novas.

## Etapa 2 — linha do tempo com comentários, menções e arquivos

Entregue em 08/12/2026 (ramo `tarefa/projetos-linha-tempo`, depende da etapa 1). Script
`scripts_banco/script_projetos_linha_tempo.sql` (versão do desktop 4.3.8.1): `projeto_registro_mencao`,
`projeto_anexo` e `projeto_tarefa_aviso` no `publico`.

**Regras** (API `controllers/geral/projeto_tarefa_comentario.js`, arquivos em `services/geral/projeto_anexos.js`):

- Comenta quem consulta a tarefa (1045.01 e participa do projeto ou tem 1045.07). Texto até 5.000 caracteres, com
  formatação simples (`**negrito**`, `_itálico_`, linhas com "- " viram lista, links); texto ou arquivo obrigatório.
- Menção (@): só participantes do projeto (responsável do projeto, interessados do projeto, responsáveis, criadores,
  auxiliares e interessados das tarefas) ativos e com 1045.01; outro código responde 422 com o caminho para incluir a
  pessoa. Quem escreve não aparece na lista de sugestões.
- Arquivos: até 10 por comentário, 20 MB cada; imagens (jpg, png, webp, gif, heic), pdf, txt, csv, xml, Office,
  OpenDocument, zip/rar/7z, dwg/dxf, mp4/mov. Ficam em disco no servidor da API (`PROJETOS_ARQUIVOS_PASTA`, padrão
  `uploads/projetos`, subpasta da empresa e do mês, nome aleatório); imagens reduzidas a 2560 px e com miniatura de
  480 px. Download só com o token do usuário e o mesmo acesso da tarefa (`GET /projeto_tarefa/:id/anexos/:anexo`).
- Editar: o autor, nas primeiras 24 h (aparece "editado"). Apagar: o autor nas primeiras 24 h; depois, o responsável
  do projeto ou o supervisor. Apagar tira o comentário da linha do tempo (fica marcado como apagado) e remove os
  arquivos do disco; excluir a tarefa também apaga os arquivos.
- Avisos no sino (link `project/tasks/view/<id>?registro=<comentário>`, que abre a tarefa no comentário): quem foi
  mencionado ("mencionou você") e quem acompanha a tarefa — responsável, auxiliares e interessados ("comentou"),
  nunca o autor nem duas vezes a mesma pessoa. Na edição, só as menções novas são avisadas.
- Prazo: rotina diária às 7h (`services/geral/projeto_tarefa_prazo_cron.js`, todas as empresas) avisa o responsável
  da tarefa aberta que vence amanhã e da que venceu nos últimos 3 dias; `projeto_tarefa_aviso` impede repetir o aviso
  do mesmo prazo.
- Log de auditoria: inclusão, edição e exclusão de comentário entram no histórico da tarefa (campo "Comentário").
- Catálogos: colunas e filtro avançado ganham "Comentários" (quantidade), "Arquivos" (quantidade) e "Último
  comentário" (data).

**Tela**: card "Linha do tempo" sempre visível na visualização e na edição da tarefa (Tudo / Comentários / Eventos),
caixa de comentário com @ (setas e Enter escolhem), Anexar, arrastar ou colar imagem, Tirar foto (celular) e
Ctrl+Enter; imagens em miniatura que abrem ampliadas com "Baixar"; a prévia da listagem mostra a contagem de
comentários e arquivos e os últimos registros.

**Desktop**: nenhum impacto (tabelas novas usadas só pelo SAX Web).
