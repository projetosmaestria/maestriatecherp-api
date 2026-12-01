# Cobrança registrada pelo SAX Web (motor único de cobrança)

Etapa 1 (30/11/2026): Sicoob pela API Cobrança Bancária v3, piloto na Ingá Empreendimentos. Especificação oficial em
`docs/manuais/bancos/sicoob/cobranca_bancaria_v3.md`.

Etapa 2 (30/11/2026): remessa e retorno CNAB 240 do Sicoob e da Caixa (SIGCB) pelo mesmo motor. Layouts em
`docs/manuais/bancos/sicoob/cnab240_cobranca.md` (planilha oficial do Sicoob) e `docs/manuais/bancos/caixa/cnab240_sigcb_cobranca.md`
(manual da Caixa de abril/2017).

## Decisões aprovadas (30/11/2026)

1. **Motor próprio** (não TecnoSpeed), único para todos os bancos: núcleo + perfil de cada banco + canais (API agora; CNAB 240/400 na etapa 2).
2. **Baixa unificada no serviço único** (`services/financeiro/baixa/receber.js`, `baixarPeloBanco`): o motor não grava baixa; só traduz o que o banco informou.
3. **Quem gera o nosso número** por convênio: banco ou SAX Web (sequência `tip_rece.PROX_NOSSO_NUM` com trava; mesmo campo e formato do desktop, ex.: `0063296-6`).
4. **Registro automático (padrão) ou manual**. Automático vale para título novo de **qualquer origem** (faturamento, contratos, lançamento manual, desmembramento, desktop), lançado a partir da data de ativação — na Ingá nenhum boleto vem do faturamento.
5. **Pix no boleto ligado por padrão** (a cooperativa precisa habilitar o Pix no cadastro do beneficiário).
6. **Convivência com o desktop por tipo de recebimento** (`tip_rece.COBRANCA_SAXWEB = 'S'`): o desktop deixa de gerar boleto novo, remessa, registro/alteração/baixa por API e retorno daquele tipo, e não regrava `PROX_NOSSO_NUM`; a 2ª via continua.
7. **Certificado e credenciais cifrados no banco** (AES-256-GCM, chave `COBRANCA_CHAVE_CRIPTOGRAFIA` fora do banco), enviados pela tela; opção de usar o certificado da empresa já enviado no Manifesto do destinatário.

## Como funciona

| Peça | Arquivo |
|---|---|
| Configuração do convênio, credenciais | `services/financeiro/cobranca_bancaria/convenio.js`, `cofre.js` |
| Título → boleto normalizado (juros/multa/desconto/protesto como o desktop) | `montagem.js` |
| Nosso número com trava | `nosso_numero.js` |
| Perfil e adaptador do banco | `bancos/sicoob.js` (registro em `bancos/index.js`) |
| Fila de comandos (REGISTRAR, ALTERAR, BAIXAR) e varredura | `registro.js` |
| Ocorrências do banco → baixa pelo serviço único | `eventos.js` |
| Movimentações, webhook, teste de conexão | `conferencia.js` |
| Rotinas | `cron.js` (`COBRANCA_BANCARIA_AGENDADO=S`) |
| Rotas | `routes/financeiro/cobranca_bancaria.js` (`/cobranca_bancaria`) |

**Varredura (a cada 5 min, por convênio ativo):** registra os títulos novos do tipo (em aberto, com valor, vencimento de hoje em diante, sem nosso número, fora de remessa, lançados a partir da data de ativação); manda ao banco a alteração de valor/vencimento feita em qualquer tela (web ou desktop); manda baixar no banco o boleto de título excluído, baixado fora do banco, agrupado ou trocado de tipo.

**Fila:** falha de comunicação (tempo esgotado, 429, 5xx, erro inesperado) volta para a fila com espera crescente (1, 5, 15, 30, 60... min, até 8 tentativas); recusa do banco é definitiva (boleto REJEITADO com a mensagem, aviso no sino para quem configurou o convênio). Depois de uma falha no registro com nosso número já reservado, a nova tentativa consulta o banco antes de reenviar (não registra duas vezes).

**Liquidação:** a conferência pede as movimentações de liquidação (5) e baixa (6) em janelas de 2 dias desde a última data conferida, grava cada ocorrência com chave única (o mesmo pagamento nunca baixa duas vezes) e baixa o título pelo serviço único, na conta do convênio: mora como juros, a mais sem explicação como multa, a menos como desconto; tarifa como título a pagar já baixado (fornecedor/plano/centro da tarifa do tipo de recebimento). Também baixa os boletos antigos da remessa do desktop no mesmo contrato (achados pelo `NUM_BLOQUETO`). O webhook só avisa (marca "pagamento avisado") e antecipa a conferência — o formato do aviso não é documentado pelo Sicoob.

**Baixa manual de boleto do SAX Web** (Baixa de recebimentos na web ou no desktop): liberada; a varredura manda baixar no banco. Os boletos registrados pelo desktop continuam com o bloqueio de antes.

## Etapa 2: remessa e retorno CNAB 240 (decisões aprovadas em 30/11/2026)

1. **Canal por convênio**: API (Sicoob) ou CNAB 240 (Sicoob e Caixa). No CNAB o SAX Web gera o nosso número e não há Pix.
2. **Boleto nasce na fila** com nosso número e linha digitável (código de barras calculado pelo perfil do banco), para imprimir ou enviar antes da remessa (`registro.prepararLocal`).
3. **Situação "Enviado"** (em remessa) até o retorno confirmar a entrada (ocorrência 02); vale como registrado para alterações e baixas.
4. **Remessa gerada pelo usuário** (`remessa.js`): junta a fila do convênio (entrada, vencimento, valor, baixa), número = `tip_rece.SEQ_REMESSA` (o mesmo do desktop) com trava, nome `cbDDMMnn.rem`, título "em remessa" (`EM_REMESSA`/`NOME_REMESSA`); baixar o arquivo marca a remessa como baixada; descartar devolve os comandos à fila (recusado se o banco já devolveu ocorrências dela).
5. **Retorno importado** (`retorno.js`): banco pelo header, convênio pelo beneficiário (ou o tipo escolhido), arquivo com hash único, ocorrências pelo perfil do banco gravadas como eventos com chave única e aplicadas pelo processador de eventos: 02 confirma, 03/26/30 rejeitam com motivos, liquidação baixa pelo serviço único, 09 segue `tip_rece.ACAO_RETORNO_OCORRENCIA_09` (NADA/BAIXA/PERDIDO/CARTORIO, como o desktop — vale também para a API), protesto marca cartório, 28 tarifa.
6. **Layouts com opções** onde o ACBr do desktop diverge do manual (versão do layout, convênio no header, códigos de instrução, brancos × zeros): padrão = manual; confirmar com os arquivos reais da Ingá ("teste dourado").
7. Permissões: gerar/baixar/descartar remessa = 113.03; importar retorno = 145.01 (já existia no desktop).

Testes: `npx jest test/financeiro/cobranca_cnab240_sicoob` (26) e `cobranca_cnab240_caixa` (22); demo `node demo/testar_cobranca_cnab.js [caixa|sicoob]` com o retorno simulado de `demo/retorno_simulado/<banco>.js` (21 conferências por banco).

**Pendente (antes de produção):** teste dourado com 1 remessa e 1 retorno reais de cada banco da Ingá (arquivos pedidos ao cliente).

## Permissões

Desktop: Recebimentos > Cobrança > **113 - Bloquetos e arquivos de remessa para cobrança**: 113.01 Acessar, **113.03 Registrar no banco**, **113.04 Alterar e prorrogar no banco**, **113.05 Configurar o convênio** (novas, também no `PERMISSOES.xml`). Baixa só do boleto: **102.34** (já existia). Consultar a configuração: 101.01.

## Testes

- `npx jest test/financeiro/cobranca_bancaria` (dígito do nosso número com os boletos reais da Ingá, corpo das chamadas, movimentações, ZIP, cálculo da baixa e o adaptador contra o simulador).
- Demo: `demo/subir.sh` sobe o Sicoob simulado (3091); `node demo/dados/cobranca_bancaria.js` gera o cenário; `node demo/testar_cobranca.js` confere de ponta a ponta (19 conferências).

## Piloto Ingá — checklist

1. Cliente: criar o aplicativo no Portal Developers do Sicoob (escopos de boletos e webhooks), com o certificado A1 e-CNPJ; passar o client_id.
2. Confirmar com a cooperativa: API e remessa ao mesmo tempo no contrato durante a transição; se os boletos antigos aparecem nas movimentações da API; Pix habilitado no beneficiário.
3. Conferir no 1º registro real: a conta corrente do contrato (sugestão: conta com o dígito, `18376`) e o endereço do token (`auth.sicoob.com.br/auth/realms/cooperado/...`, ainda não confirmado na documentação lida).
4. API do cliente com `COBRANCA_BANCARIA_LIBERADO=S`, `COBRANCA_BANCARIA_AGENDADO=S`, `COBRANCA_CHAVE_CRIPTOGRAFIA` e `API_URL_PUBLICA` (https); aplicar `scripts_banco/script_cobranca_bancaria.sql` (ou a versão do desktop) e o desktop com o bloqueio.
5. Ativar o convênio do tipo 3 "BOLETO BANCOOB" com "SAX Web" gerando o nosso número a partir do próximo da sequência (63298) e registro automático; começar com boletos de valor baixo.

## Limites conhecidos

- Com "banco gera o nosso número", um tempo esgotado no registro pode, em tese, deixar um boleto no banco sem o número no SAX (a nova tentativa não tem como consultar sem o nosso número). Na Ingá o SAX Web gera o número.
- O registro automático roda pela varredura (até 5 min depois do lançamento), não no mesmo instante.
- CNAB 240/400, outros bancos e a remessa de pagamentos na estrutura comum: etapas 2 a 4.
