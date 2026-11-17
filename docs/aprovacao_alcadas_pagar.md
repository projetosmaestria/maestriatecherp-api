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
14. **Visibilidade do aprovador** (`motor.titulosDoAprovador` / `aprovadorDoTitulo`): sem 115.23 (ver pagamentos sem aprovação), o
    usuário enxerga na listagem, no título e na prévia de Pagamentos os títulos em que é aprovador vigente de alguma etapa do
    ciclo atual (direto, substituto ou pleno acima; situação A, P ou R), em que já agiu (trilha) ou que têm dúvida endereçada
    a ele. Abrir a tela Pagamentos continua exigindo 115.01.
13. Filtro avançado de pagamentos: campo "Aprovação por alçada" e atalhos "Aguardando a cadeia de alçada" e "Reprovados na alçada".

## Etapa 3: API do aplicativo

15. **Fila** (`GET /alcadas/fila`, `services/financeiro/alcada/fila.js`): abas aprovar (etapa atual que o usuário decide),
    pendentes (dúvida em aberto que ele decide ou que foi endereçada a ele) e decididos (aprovou/reprovou nos últimos 30 dias),
    com contadores, filtros (empresa, centro de custo, projeto, natureza, tipo de pagamento, período, texto), ordem por
    vencimento e `selecionavel` (seleção múltipla: o usuário decide o título sozinho). Opções dos filtros em `/alcadas/fila/filtros`.
16. **Detalhe** (`GET /alcadas/titulos/:id`): além da cadeia e da trilha, `titulo` (nota, emissão, forma de pagamento, fornecedor,
    banco/agência/conta/PIX, empresa, centro de custo, projeto, natureza, histórico e alertas: dados bancários alterados depois
    da entrada, nível elevado pelas regras, sem aprovador), `anexos` e `documento_ausente` (regra quando não há documento).
17. **Assinatura** (`assinatura.js`): PIN de 6 números por aparelho (`principal.app_dispositivo`, scrypt + sal; PINs óbvios
    recusados; trocar exige o PIN atual ou a senha do login). Antes de decidir, o aplicativo pede `POST /alcadas/desafio`
    (ação + títulos, 2 minutos, uso único) e manda `{ origem: 'APP', desafio_id, dispositivo_id, pin }` na decisão (aprovar,
    reprovar, pendente, lote). 5 PINs errados bloqueiam o aparelho por 15 minutos. Decisão com origem APP sem assinatura: 401.
    A trilha guarda `PIN|aparelho|desafio|sha256(nonce|ação|títulos|usuário)`. Na web vale a sessão do usuário.
18. **Documento fiscal ausente** (`conferirDocumentoFiscal`): sem anexo, XML ou foto da nota, o parâmetro da empresa decide —
    B bloqueia a aprovação (422 `sem_documento`), J exige `justificativa` (422 `justificativa_documento`), gravada na trilha.
19. **Lote** (`POST /alcadas/aprovar_lote`): uma assinatura (ação `lote`) para os títulos escolhidos; só os que o usuário decide
    sozinho; cada título na sua transação; devolve aprovados, soma e o resultado de cada um.
20. **Anexos** (`anexos.js`): anexos do título (`anexo_conta_pagar`), XML da NF-e da nota (`nfe_destinadas` pela chave, ou
    `xml_fatur`) e fotos da nota (`cad_nf_fotos`). `GET /alcadas/titulos/:id/anexos/:ref/link` devolve um caminho assinado
    (HMAC do SECRET, 5 minutos, com a empresa e o usuário) aberto por `GET /alcadas/anexo/:token` sem JWT, inline e sem cache.
21. **Push** (`push.js`): FCM HTTP v1 com a conta de serviço do projeto Firebase no caminho de `FCM_CREDENCIAIS`
    (`bancoEmpresa.config`, por empresa: `EMPRESA_<PREFIXO>_FCM_CREDENCIAIS`). Sem a variável, só o sino. Todo aviso da alçada
    (título na fila, dúvida, resposta, reprovação, alertas) vai também por push aos aparelhos ativos do usuário; token recusado
    pelo FCM é apagado. Não entra no `.env.example` (o dotenv-safe derrubaria a API sem ela).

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

## Cartão corporativo: aprovação a cada título ou pela fatura (16/11/2026)

Cada cartão corporativo (Financeiro > Cartões corporativos, `cartao_corporativo.APROVACAO_ALCADA`) escolhe o modo:

| Modo | O que entra na alçada |
|---|---|
| **A cada título (compra)** — `T`, padrão | Cada compra, parcela, encargo e tarifa, como qualquer título, e também o título da fatura fechada (as compras saem da fila, `X`, quando a fatura fecha e o agrupamento as marca). |
| **Pela fatura** — `F` | Só o título da fatura fechada. As compras do cartão ficam fora (`X`). |

O gatilho de `ct_pagar` não muda: continua pondo todo título novo na fila. Quem decide é o motor:

- `foraPeloCartao()` é conferido na montagem da cadeia (`montarCadeia`). Com o cartão em `F`, o título sai da fila (`X`, com a linha `FORA` na trilha) antes de a cadeia ser montada, então nenhum aprovador é avisado. Isso vale para os títulos que já são itens do cartão e também para o título ainda não trazido para ele (tipo de pagamento ligado, mesma empresa, lançado desde o início do controle, que não é o título de uma fatura nem resultado de agrupamento).
- `retirarPeloCartao()` é chamado pela API na mesma transação em que lança a compra ou o encargo/tarifa, ou em que traz a nota para o cartão.
- `reavaliarCartao()` marca `REABRIR` nos itens em aberto quando o modo do cartão muda. A cadeia é refeita pelo modo novo: de `F` para `T`, as compras em aberto passam a pedir aprovação.
- Reabrir a fatura devolve as compras para a fila (gatilho, situação `A` com `REABRIR`). No modo `F`, a montagem da cadeia tira essas compras de novo.

O SAX desktop não conhece o modo. Ele só lê `aprovacao_titulo`, que é o que o motor grava.

## Etapas seguintes (proposta)

Etapas 4 e 5: aplicativo. Etapa 6: homologação.
