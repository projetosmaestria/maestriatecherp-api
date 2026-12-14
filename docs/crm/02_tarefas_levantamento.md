# CRM: Tarefas, lotes, chamadas e compromissos (etapa 5) — levantamento e decisões

- Data: 12/12/2026. Pedido: "começar o levantamento da próxima parte do CRM (tarefas, lotes, chamadas, compromissos)" (migração do
  CRM para o SAX Web; sem chamado: melhoria interna).
- Fontes: desktop `../newsax` (ramo develop), API e front do SAX Web, bases de teste do servidor 241 (só leitura, só contagens).
- Decisões aprovadas em 12/12/2026 (respostas: 1 só no desktop, sem tela na web; 2 não trazer; 3b; 4 fora; 5 fora, sem tela; 6 fora;
  7 não migrar; 8a; 9, 11 e 12 como recomendado; 10a; 13 marcar o que foi feito e o resto como fora do escopo).

## Desktop (resumo)

Caminhos relativos a `../newsax/Forms And Units/CRM/`.

- **Tarefas (192)**: consulta `forms_consulta/u_consultatarefacrm`, cadastro `forms_cadastro/u_cadastrotarefacrm`, filtro
  `forms_filtro/u_filtroTarefaCrm`, SQL em `data_module/u_dm_tarefa_crm.pas:177-219`, fluxo em `objetos/uTarefaUtils.pas`
  (receber 326-438, aprovar 84-170, rejeitar 440-524, reabrir 308-324, apontamento 32-68). Situação interna RECEBER → RECEBIDA →
  APROVACAO → APROVADA/REJEITADA (`objetos/uEnumStatusTarefaCRM.pas`), status do usuário em `status_crm`, histórico em
  `crm_historico_situacao_tarefa`, informações em `crm_tarefa_informacao`, apontamentos em `apontamento_tarefa`. Permissões 192.01
  Ver, .02 Aprovar, .03 Rejeitar, .04 Reabrir, .05 Receber, .06 Criar, .07 Alterar, .08 Excluir, .09 Ver de outros, .10 Finalizar de
  outros. "Relativo a" com 12 tipos (lead, contrato, contrato da editora, recebimento, pagamento...).
- **Tipo de tarefa (411)** e **tipo de lote (410)**: `View/uFrmTipoTarefa`, `View/uFrmTipoLoteTarefa` (descrição, ativo).
- **Lotes de tarefas (198)**: `forms_consulta/u_consultaLoteTarefa`, `forms_cadastro/u_cadastroLoteTarefas` (modelo, envolvidos,
  e-mail aos envolvidos), "Iniciar ligações desse lote" (`forms_cadastro/u_inicialigacao.pas`).
- **Apontamento direto** (`forms_cadastro/u_cadastroApontamentoRapidoTarefa`, código de barras) e **Status de tarefas**
  (`forms_consulta/u_consultastatuscrm`, sem permissão).
- **Do lead** (`View/untLeads.pas`): Nova tarefa (3938), Novo lote (4010-4040), Nova chamada (3910, confere 194.01 por engano; o
  certo seria 191.05), Novo compromisso (3985, confere 195.01 por engano; o certo seria 191.06). Chamada em `crm_chamada`
  (`forms_cadastro/u_cadastrochamadacrm`); compromisso na `agenda` (`forms_cadastro/u_cadastrocompromisso`, a mesma da Agenda).
- Parâmetros do sistema: `CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO` (`u_cadastrotarefacrm.pas:314`; com 'N' o texto de encerramento é
  obrigatório) e `CRM_APONTAMENTO_CODIGO_BARRAS_COLABORADOR` (apontamento direto).
- Defeitos vistos (não migrados): filtro de visibilidade com `OR` sem parênteses (`u_dm_tarefa_crm.pas:214`); "Aprovar" não faz nada
  quando outro usuário criou a tarefa (`uTarefaUtils.pas:100-111`); colunas de % concluído do lote sempre zeradas
  (`u_consultaLoteTarefa.pas:270-272`); novo lote a partir de modelo tira os envolvidos do modelo; lote concluído com tarefas
  pendentes no apontamento direto; exclusão do lote deixa tarefas apontando para ele.

## Uso nas bases do 241 (só contagens)

| Recurso | Uso |
|---|---|
| Tarefas (`crm_tarefa`) | 10 bases; uma com 10,6 mil (92% "contrato da editora"), duas com cerca de 300; nenhuma criada em 2026 (última em 09/2025) |
| Lotes | 148 numa base (98 tarefas dela apontam para lotes apagados), 1 a 4 nas demais; nenhum modelo |
| Tipo de tarefa / de lote | 3 a 15 tipos / 1 a 3 |
| Status de tarefas | 2 a 6 por base, em 4 bases |
| Apontamentos | 5 no total |
| Chamadas (`crm_chamada`) | 10 no total |
| Compromissos | na `agenda`, que o SAX Web já tem (Vendas > Utilitários > Agenda, 578), já com o lead |

## Decisões (aprovadas em 12/12/2026)

1. **Tarefas antigas do desktop (`crm_tarefa`)**: ficam só no desktop; sem tela de consulta na web. (O relatório de leads continua
   mostrando as antigas do lead, marcadas "SAX desktop", como na etapa 4c.)
2. **Fluxo receber / aprovar / rejeitar / reabrir**: não vem. As tarefas do CRM seguem as situações da tarefa de projeto (decisão de
   12/12 em `saxweb-ia/decisoes/vendas/crm_oportunidades_leads.md`).
3. **Tipo de tarefa (411)**: fora (opção b).
4. **Status de tarefas**: fora.
5. **Lotes (198) e tipo de lote (410)**: fora, sem tela na web (nem a ação em lote de criar tarefas).
6. **"Iniciar ligações desse lote"**: fora.
7. **Nova chamada (`crm_chamada`)**: não migrar.
8. **Novo compromisso (8a)**: o "Mais ações" do lead abre a Agenda com o compromisso novo já ligado ao lead (191.06 Criar
   Compromissos, conferida também na API quando o compromisso vem do lead, além da 578.02 da Agenda) e volta para o lead ao gravar;
   a prévia mostra os 3 próximos compromissos, o formulário ganha o cartão "Compromissos" (próximos e os 10 anteriores, clique abre
   a Agenda no compromisso) e o relatório de leads ganha o bloco "Compromissos". Quem vê o lead vê os compromissos dele (assunto,
   data, responsável e local); abrir o compromisso segue a Agenda (sem a 578.05, só os de que participa).
9. **Apontamento e apontamento direto**: fora (as tarefas do CRM não têm horas).
10. **Parâmetros (10a)**: `CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO` vale para as tarefas do CRM no SAX Web: com "Não", concluir a tarefa
    pede a observação de encerramento, gravada como comentário na linha do tempo ("Encerramento: ..."); a API responde 422
    `observacao_conclusao` e as telas (menu, quadro e formulário das tarefas) pedem o texto e gravam de novo. Não vale para as
    tarefas de projeto. `CRM_APONTAMENTO_CODIGO_BARRAS_COLABORADOR` entra no catálogo como "só no SAX desktop". Os dois ficam em
    Parâmetros do sistema, assunto CRM.
11. **Permissões**: sem códigos novos; 191.06 Criar Compromissos. O erro do desktop (194.01/195.01) não é corrigido lá.
12. **Banco**: sem script. Com as decisões 1, 3 e 5 não há coluna nova nem consulta das tabelas antigas; os lotes apagados que
    ainda aparecem nas tarefas antigas não são mexidos (o desktop só lista tarefa com lote `= 0`: trocar por `NULL` tiraria essas
    tarefas da consulta dele).
13. **Artefato**: Tarefas, Tipo de tarefa, Lotes, Tipo de lote, Apontamento direto e Status de tarefas como "fora do escopo"; no
    lead, "Novo compromisso" feito e "Novo lote de tarefas" e "Nova chamada" como "não se aplica".

## Entregue (etapa 5, ramo `tarefa/crm-leads-compromissos`)

- API: `controllers/crm/lead_compromissos.js` (`GET /crm_lead/:id/compromissos`, `deVarios`), resumo do lead com os próximos
  compromissos, bloco `compromissos=1` no relatório, 191.06 no `POST /agenda` com `origem=lead`, observação de encerramento em
  `controllers/geral/projeto_tarefa.js` (`observacaoDaConclusao`) e `controllers/crm/oportunidade_tarefas.js`
  (`observacaoObrigatoria`), os dois parâmetros no catálogo. Testes: `test/crm/lead_compromissos.test.js`,
  `test/crm/oportunidade_tarefas.test.js`, `test/crm/lead_funil.test.js`.
- Front: `crm/leads/utils/compromissos.js` (prévia, cartão, link), "Novo compromisso" no Mais ações, Agenda com `?lead=` e
  `?compromisso=`, "Compromissos" no relatório, `gravarComEncerramento` em `project/tasks/utils/comum.js`.
