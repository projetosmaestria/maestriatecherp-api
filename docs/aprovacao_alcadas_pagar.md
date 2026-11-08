# Aprovação de contas a pagar por alçadas

Proposta "Orçamento — Aprovação de Contas a Pagar por Alçadas" (Baterias Eletran, v1.1). Decisões aprovadas em 08/11/2026.
Estrutura: `scripts_banco/script_alcadas_pagar.sql` e `script_alcadas_permissoes.sql`. Código: `services/financeiro/alcada/`
(`motor.js`, `cadastros.js`, `cron.js`), `controllers/financeiro/alcada.js`, rota `/alcadas`.

## Como funciona

1. **Ativação por empresa** (Parâmetros > Empresas > Parâmetros da empresa, assunto Contas a pagar): `alcada_ativa` e
   `alcada_data_corte`. Só títulos lançados a partir da data entram; os anteriores seguem a regra de antes.
2. **Entrada no motor**: o gatilho `alcada_ct_pagar_ai` coloca em `aprovacao_titulo` (REABRIR = 'S') todo título novo em aberto
   da empresa (desktop, SAX Web, aplicativo, importação), sem provisão nem agrupamento; `alcada_ct_pagar_bi` grava
   LIBERADO_PAGAMENTO = 'N'. Título que já nasce pago (conciliação, conciliadora) fica fora. A provisão que vira título entra
   pelo `alcada_ct_pagar_bu`. A ativação com data no passado é coberta pela sincronização.
3. **Cadeia** (`motor.montarCadeia`, chamada pela sincronização a cada 2 minutos e por `POST /alcadas/sincronizar`):
   - nível exigido = faixa de valor da parcela (`alcada_nivel`) elevada pelo maior nível mínimo das regras que se aplicam
     (`alcada_regra`: empresa, plano financeiro com as contas filhas, centro de custo, projeto) mais o maior escalonamento;
   - uma etapa por nível, do primeiro até o exigido; nível sem aprovador vigente é dispensado (registrado na trilha),
     menos o exigido, que espera o cadastro (`SEM_APROVADOR = 'S'`);
   - título com rateio: vale o centro de custo e o projeto do próprio título.
4. **Decisão** (`motor.decidir`, `POST /alcadas/titulos/:id/aprovar|reprovar`):
   - decide quem é aprovador vigente (`alcada_aprovador`, ou substituto em `alcada_substituto`) do nível da etapa atual;
   - **alçada plena**: o aprovador decide também as etapas abaixo do nível dele (ficam dispensadas) — decide sozinho até o
     próprio nível; **compartilhada**: só a etapa do próprio nível;
   - **supervisor não tem atalho** e a permissão 115.15 (baixar sem aprovação) não vale para título na alçada;
   - reprovar exige motivo; o Financeiro corrige e reenvia (`/reenviar`, 1022.02), que monta um ciclo novo;
   - cadeia concluída: situação AP, `LIBERADO_PAGAMENTO = 'S'`, `DATA_APROVACAO` e uma linha no HISTORICO.
     `APROVADOR_ID` não é mexido (no desktop ele é o aprovador designado).
5. **Trava**: o gatilho `alcada_ct_pagar_bu` recusa a baixa (VALOR_PAGO / COD_CAIXA) e a liberação gravadas fora do motor
   enquanto o título não estiver AP — vale para o desktop e qualquer outra porta. A API confere antes, com mensagem
   amigável (`baixa.conferirAlcada`, conciliação bancária, `PUT /contas_pagar/:id/aprovacao`, aprovação pelo WhatsApp).
6. **Reabertura**: alterar valor, fornecedor, plano, centro de custo, projeto ou empresa de título em aberto marca REABRIR
   e volta a liberação para N; a próxima sincronização monta um ciclo novo. O vencimento não reabre. Mudar níveis,
   regras, aprovadores ou substitutos refaz as cadeias que ainda não tiveram nenhuma decisão no ciclo.
7. **Agrupamento**: o título agrupado sai da fila (situação X); os gerados pelo agrupamento entram como títulos novos.
   Baixa parcial de título autorizado: o restante herda a autorização (`herdarAutorizacao`).
8. **Trilha** (`aprovacao_trilha`): só inclusão (gatilhos recusam UPDATE/DELETE), cada linha com o hash da anterior do mesmo
   título; `GET /alcadas/titulos/:id` devolve a trilha com `integra` (conferência dos hashes).

## Etapa 2: pendente, desfazer e alertas

9. **Pendente** (`POST /alcadas/titulos/:id/pendente`): quem decide a etapa grava a dúvida, o destinatário (Financeiro =
   usuários com 1022.02; comprador do título; ou uma pessoa `U:<código>`) e o prazo de retorno (padrão:
   `alcada_prazo_pendente_horas` da empresa). O título fica P e sai da fila "A aprovar", mas o **SLA continua correndo**.
   O destinatário recebe aviso no sino. A resposta (`/responder`, destinatário ou 1022.02) devolve o título para A e avisa
   quem perguntou. Decidir com a dúvida em aberto encerra a dúvida sem resposta (E); refazer a cadeia também.
10. **Desfazer** (`/desfazer`): cada decisão (aprovar, reprovar, pendente) guarda em `aprovacao_titulo.DESFAZER` o estado
    anterior (etapas, situação, prazo, liberação e dúvidas). Só quem agiu desfaz, em até 10 s (3 s de folga para a rede), e
    nunca título já baixado. Depois disso, só o Financeiro reenviando (ciclo novo). A trilha registra DESFEZ.
11. **Reprovação** avisa o Financeiro (1022.02) com o motivo.
12. **Alertas** (`motor.alertar`, rotina a cada 15 minutos e `POST /alcadas/alertas`): prazo de decisão vencido (aprovadores da
    etapa e Financeiro), vencimento hoje/amanhã ou vencido sem autorização (aprovadores e Financeiro; reprovados só ao
    Financeiro) e dúvida sem resposta no prazo (quem perguntou, destinatários e Financeiro). Um aviso por pessoa e assunto,
    no máximo a cada 24 h por título (`SLA_ALERTADO_EM`, `VENC_ALERTADO_EM`, `aprovacao_pendencia.ALERTADO_EM`).
13. Filtro avançado de pagamentos: campo "Aprovação por alçada" e atalhos "Aguardando a cadeia de alçada" e "Reprovados na alçada".

## Conexão do motor

As gravações do motor em `ct_pagar` rodam com `SET @alcada_motor = 1` na conexão da transação (`motor.comMotor`), para o
gatilho aceitar a liberação. A variável é zerada no `finally`. Não use esse recurso fora do motor e da baixa parcial.

## Situações

| Situação | Significado |
|---|---|
| A | A aprovar (etapa atual aguardando decisão) |
| P | Pendente (dúvida enviada; etapa 2) |
| R | Reprovado (volta ao Financeiro) |
| AP | Autorizado a pagar |
| X | Fora da aprovação (agrupado ou excluído) |

## Etapas seguintes (proposta)

Etapa 3: API do aplicativo (fila, filtros, lote, PIN com código de uso único, anexos por link temporário, push).
Etapas 4 e 5: aplicativo. Etapa 6: homologação.
