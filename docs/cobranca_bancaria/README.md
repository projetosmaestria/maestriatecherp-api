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

**Período conferido (correção de 10/12/2026, caso da estefani):** cada conferência começa em `CONFERIDO_ATE` (que só avança). A primeira, sem `CONFERIDO_ATE` nem "registrar a partir de", olha **30 dias** para trás (antes eram 2, e um boleto do desktop pago antes disso nunca era baixado). Nos bancos com consulta por título (Cresol) não há período: ver o item 5 da etapa 3. Nos demais, na tela do tipo de recebimento, "Conferir agora" pergunta a data de início (padrão: a última conferida; até 31 dias para trás), enviada em `POST /cobranca_bancaria/rotina` como `{ conferir: true, tipo, desde }`: busca de novo aquele período sem fazer `CONFERIDO_ATE` voltar. Ocorrência repetida não baixa de novo (chave única), e liquidação de título já baixado com o mesmo valor (ex.: pela consulta do desktop) fica como ignorada, sem o aviso de "pagamento em dobro". Testes: `npx jest test/financeiro/cobranca_conferir_desde`.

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

## Etapa 3: Cresol pela API (decisões aprovadas em 02/12/2026)

Perfil `bancos/cresol.js` (manual em `docs/manuais/bancos/cresol/api_cobranca.md`), piloto estefani (tipos 5, 8 e 36).

1. **Canal API**, como o desktop (CNAB 240 da Cresol só se algum cliente pedir).
2. **Usuário e senha do cooperado** por tipo de recebimento, cifrados no convênio (`USUARIO_API_CIFRADO`/`SENHA_API_CIFRADA`); ao ligar a cobrança sem informar, a API copia os do desktop (`tip_rece.USUARIO_CRESOL`/`SENHA_CRESOL`). A identificação do aplicativo fica no `.env` (`COBRANCA_CRESOL_APP_ID`/`COBRANCA_CRESOL_APP_SECRET`). Cada perfil diz como autentica em `capacidades.credenciais` (`certificado` | `usuario_senha`).
3. **Nosso número pelo SAX Web** no formato do desktop (`09` + 11 dígitos + DV, inclusive "P"), continuando `PROX_NOSSO_NUM`.
4. **Id da Cresol** em `cobranca_titulo.ID_BANCO` e nos campos do desktop (`ct_receb.CRESOL_ID` e `BOLETO_API_ID`); alterar, baixar e consultar usam o id.
5. **Sem aviso do banco**: a conferência consulta **cada boleto em aberto pelo id da Cresol** (`GET /titulos/{id}`, id em `ct_receb.CRESOL_ID`/`BOLETO_API_ID`, origem `CONSULTA`): de hora em hora os títulos em aberto do tipo que vencem em até 40 dias; às 5h30 e no "Conferir agora", todos. Liquidação com crédito, juros/desconto pela diferença e tarifa (ocorrências "D"). **Correção de 10/12/2026 (estefani):** antes a conferência listava `LIQUIDADO`/`BAIXADO_*` com `dt_processamento` desde `CONFERIDO_ATE`, mas esse filtro da Cresol é a **data de registro** do boleto (o desktop o chama de "Data registro" em Imprimir duplicatas): boleto pago mais de 2 dias depois de registrado nunca era baixado. Consulta de diagnóstico de um título: `GET /cobranca_bancaria/titulo/:codigo/banco` (só leitura, sem dados do pagador).
6. **Alterar valor**: a API só altera o vencimento; mudar o valor baixa o boleto no banco e registra um novo (`registro.substituir`, aviso no sino para mandar o boleto novo ao cliente).
7. **Boletos registrados pelo desktop** (mesmo tipo, `NUM_BLOQUETO` no formato da Cresol) são baixados pela conferência.
8. **Sem Pix** (forçado "N") e sem webhook ("Ativar aviso de pagamento" responde 422).
9. Juros como `VALOR_FIXO` por dia e multa percentual, a confirmar na homologação.
10. Simulador `demo/cresol_simulado.js` (3092) e homologação real quando a Cresol der acesso.
11. Piloto estefani começando pelo tipo 36; com a cobrança pelo SAX Web ligada, o desktop deixa de registrar o tipo (trava genérica da etapa 1).
12. Permissões de sempre (113.01, 113.03, 113.05, 102.34).

Script: `scripts_banco/script_cobranca_cresol.sql` (colunas `ID_BANCO`, `USUARIO_API_CIFRADO`, `SENHA_API_CIFRADA`). Testes: `npx jest test/financeiro/cobranca_cresol` (20); demo `node demo/dados/cobranca_cresol.js` + `node demo/testar_cobranca_cresol.js` (18 conferências).

**Pendente (antes do piloto):** documentação oficial e usuário de homologação da Cresol; conferir os pontos de `api_cobranca.md`.

## Etapa 4: Itaú e Inter pela API (decisões aprovadas em 05/12/2026)

Perfis `bancos/itau.js` e `bancos/inter.js` (manuais em `docs/manuais/bancos/itau/api_cobranca.md` e `docs/manuais/bancos/inter/api_cobranca.md`, este com a especificação oficial do Inter). Levantamento no desktop: `../newsax/Forms And Units/_Shared/u_dm_boleto.pas` (Itaú linhas 4043–4057, Inter 4124–4135). A base de testes não tem nenhum tipo do Itaú ou do Inter com a API ligada: o piloto vem de cliente.

1. **Mesmo motor e mesma tela**; ao ligar a cobrança pelo SAX Web, o desktop deixa de registrar o tipo (trava genérica da etapa 1, vale para qualquer banco).
2. **Credenciais (a)**: ao ligar sem informar, a API copia do desktop o client_id, o client_secret, o certificado (`.crt` + `.key`, só quando o campo guarda o conteúdo PEM e não o caminho do arquivo) e, no Itaú, a chave Pix (`tip_rece.CLIENT_ID_ITAU`/`CLIENT_SECRET_ITAU`/`CERTIFICADO_CRT_ITAU`/`CERTIFICADO_KEY_ITAU`/`CHAVE_PIX_ITAU` e os `_INTER`), que passam a ficar cifrados no convênio. Novo tipo de credencial `cliente_secreto` em `capacidades.credenciais`.
3. **Certificado `.crt` + `.key`** (`certificado_pem.js`): aceita PEM, PEM em base64 ou DER; confere se a chave é a do certificado, lê titular, CNPJ e validade; aviso no sino 30 dias antes de vencer (uma vez por dia por convênio, na conferência de hora em hora; vale para todos os bancos).
4. **Banco**: `scripts_banco/script_cobranca_itau_inter.sql` (`cobranca_convenio.CLIENT_SECRET_CIFRADO`, `CERTIFICADO_CHAVE_CIFRADA` e `CHAVE_PIX`); o id do boleto no banco reaproveita `cobranca_titulo.ID_BANCO`.
5. **Homologação × produção** por convênio.
6. **Pix no boleto** ligado por padrão. Itaú: com Pix, registro pela API de boleto com QR Code e a chave Pix do convênio (obrigatória com o Pix ligado). Inter: a chave Pix é a da conta no banco; Pix desligado envia `formasRecebimento: ["BOLETO"]`.
7. **Itaú — nosso número** pelo SAX Web (8 dígitos + DAC módulo 10, carteira do tipo, padrão 109), continuando `PROX_NOSSO_NUM`; gravado como `NNNNNNNN-D`. Código do beneficiário = agência (4) + conta (7) + dígito (1), sugerido pela conta movimento.
8. **Itaú — funções**: registrar, alterar vencimento, alterar valor e baixar; "boleto já existe" recupera o boleto pela consulta (mesmo valor).
9. **Itaú — pagamento (a)**: conferência de hora em hora pela francesinha (liquidações, liquidações por Pix e baixas de cada dia desde `CONFERIDO_ATE`), tarifa pelo líquido lançado. O aviso de pagamento do Itaú fica para quando houver credencial de piloto para conferir.
10. **"Registrar ao faturar"** do desktop substituído pelo registro automático do motor (qualquer origem, até 5 min).
11. **Inter — registro em duas fases**: o `POST /cobrancas` devolve o código da solicitação; o adaptador consulta 3 vezes em 1,5 s e, se o boleto ainda não saiu, o motor grava o código (`ID_BANCO`) e deixa o comando na fila com "Enviado ao Inter; aguardando o banco gerar o boleto." — a rodada seguinte consulta pelo código (não reenvia) e completa nosso número, linha digitável e Pix. `FALHA_EMISSAO` vira rejeição com o motivo do banco.
12. **Inter — funções**: registrar, alterar vencimento e valor (`PATCH /cobrancas/{id}`, que a API v3 permite), cancelar (baixa) e 2ª via do banco em PDF. Corrige o desktop, que não manda alteração ao Inter.
13. **Inter — pagamento**: aviso de pagamento (webhook, um por conta) mais a conferência de hora em hora (recebidos, marcados como recebidos, cancelados e expirados).
14. **Inter — conta corrente** (`x-conta-corrente`) em toda chamada; o Inter não pede código do beneficiário (o campo some da tela).
15. Fora desta etapa: CNAB do Itaú, Santander, Banco do Brasil e os demais bancos.
16. **Cresol — 2ª via do banco**: a Cresol (e o Itaú) não emite PDF pela API; a API responde 422 com a orientação e o item "2ª via do banco (PDF)" fica desabilitado com a explicação (`pdf_banco` na situação do boleto), indicando a 2ª via normal do boleto, que tem a mesma linha digitável.

Permissões de sempre (113.01, 113.03, 113.04, 113.05 e 102.34), sem código novo. Testes: `npx jest test/financeiro/cobranca_itau test/financeiro/cobranca_inter test/financeiro/cobranca_aviso_certificado`; simuladores `demo/itau_simulado.js` (3088) e `demo/inter_simulado.js` (3089) no `subir.sh`; dados do demo `node demo/dados/cobranca_itau_inter.js` (tipos "Boleto Itaú", com as credenciais copiadas do desktop, e "Boleto Inter", com as credenciais enviadas pela tela).

**A confirmar na homologação (com o piloto):** formato do `NUM_BLOQUETO` que o desktop grava para os dois bancos; se a francesinha do bolecode repete as liquidações da comum; o cálculo da tarifa do Itaú; se `filtrarDataPor=PAGAMENTO` do Inter traz cancelados e expirados; o aviso de pagamento do Itaú.

## Etapa 5: Bradesco e Sicredi por arquivo CNAB 400 (16/12/2026, chamado 52495)

1. **Canal CNAB400** em `cobranca_convenio.CANAL`: mesma tela, fila, remessa, retorno e permissões do CNAB 240; sem script de banco. Layouts em `docs/manuais/bancos/bradesco/cnab400_cobranca.md` e `docs/manuais/bancos/sicredi/cnab400_cobranca.md`.
2. **Peças**: `cnab400.js` (núcleo), `bancos/<banco>.js` (nosso número, código de barras) e `bancos/<banco>_cnab400.js` (remessa e retorno). O retorno reconhece sozinho CNAB 240 ou 400 e recusa arquivo de remessa.
3. **Nosso número igual ao do desktop** (carteira/número-DV no Bradesco; ano/byte+sequencial-DV no Sicredi), com a mesma sequência do tipo de recebimento. Conferido com 5.648 boletos já emitidos pelo desktop: 5.647 iguais (o outro teve o dígito editado à mão).
4. **Sicredi não altera o valor por arquivo** (`capacidades.alterarValor = false`): a próxima remessa leva a baixa do boleto e um novo, e o sino avisa.
5. **Conferências ao gravar o convênio**: no Sicredi, a agência da conta movimento precisa ter o posto (`0165.02`); no Bradesco, agência, conta com DV e carteira (padrão 09).
6. **Sem QR Code Pix** nos dois.

Testes: `npx jest test/financeiro/cobranca_cnab400`; demo `node demo/testar_cobranca_cnab.js [bradesco|sicredi]`.

**Pendente (antes de produção):** comparar com 1 remessa e 1 retorno reais de cada banco e homologar o arquivo com o banco.

## Rateio de crédito no banco — Sicoob (decisões aprovadas em 11/12/2026, chamado 52427)

O banco divide cada pagamento do boleto (inclusive pelo Pix do boleto híbrido) entre a conta do convênio e as contas de até 5 fornecedores, por percentual. Serviço `services/financeiro/cobranca_bancaria/rateio.js`; manual em `docs/manuais/bancos/sicoob/cnab240_cobranca.md` (segmento Y-50) e `cobranca_bancaria_v3.md` (`rateioCreditos`).

1. **Configuração no tipo de recebimento**: seção "Rateio no banco" do quadro Cobrança registrada (gravada pelo mesmo botão, 113.05), com a marcação e até 5 fornecedores + percentual (`tipo_recebimento_rateio`). O split antigo do desktop (`tip_rece.SPLIT`, `tipo_recebimento_forneced_split`, `LancarSplit`) não é usado.
2. **Só percentual, sem sobras**: a soma dos fornecedores fica abaixo de 100%; a conta do convênio (principal) vai com o restante, e o total enviado fecha em 100%. O Sicoob calcula sobre o **valor cobrado** (juros e multa entram na divisão) — não há parâmetro.
3. **Dados bancários do cadastro do fornecedor** (banco, agência, conta com o dígito; titular e CPF/CNPJ = os do fornecedor; conta "CC") e plano/centro/tipo de pagamento do "Split" do fornecedor. Faltando algo, a gravação do convênio responde 422 com a lista, e o boleto não vai ao banco (erro não transitório na fila).
4. **Envio**: API v3 (`rateioCreditos`, conta principal = a do convênio, `codigoTipoValorRateio` 1, `codigoTipoCalculoRateio` 1, `quantidadeDiasFloat` 0) e CNAB 240 (um segmento Y-50 por fornecedor, só na entrada; a conta da empresa não vai no arquivo). Só bancos com `capacidades.rateio` (hoje o Sicoob).
5. **O rateio do envio fica com o boleto** (`cobranca_titulo_rateio`, com os dados bancários do momento): mudar o tipo não muda os boletos já enviados.
6. **Liquidação pelo banco** (API ou retorno): o título a receber é baixado pelo total na conta do convênio e cada fornecedor ganha um título a pagar **já baixado** na mesma conta (valor pago × percentual, em centavos; documento `RAT <documento>`, `CONTA_RECEBER_SPLIT_ID` = título a receber, sem conciliar). O estorno da baixa do título a receber é recusado (409) enquanto esses pagamentos estiverem baixados.
7. **Ocorrências**: rejeição do Y-50 no retorno e os movimentos 33/34 viram evento `RATEIO`, com aviso no sino; a tarifa segue o caminho de sempre.
8. **Baixa manual**: na web, a tela de baixa avisa que a parte dos fornecedores não é lançada (`aviso_rateio` do preparar); o desktop não foi alterado (aviso no post da wiki).
9. **Banco**: `scripts_banco/script_cobranca_rateio.sql` (versão do desktop 4.3.9.4). Sem o script, a seção não aparece e o resto da cobrança segue igual.

Testes: `npx jest test/financeiro/cobranca_rateio`; demo `node demo/dados/cobranca_rateio.js` (tipo "Boleto Sicoob com rateio", Hidrotec 10% e Tintas Aurora 5%, Brilho Elétrica sem conta para a recusa; o Sicoob simulado confere o `rateioCreditos`).

**A confirmar na homologação:** a conta de destino vai com o dígito na API (`numeroContaCorrente`); o formato da parcela do Y-50 (posições 140–145, gravada com zeros à esquerda); floating e data do crédito zerados; se a cooperativa exige contrato de rateio ativo antes do primeiro boleto.

## Permissões

Desktop: Recebimentos > Cobrança > **113 - Bloquetos e arquivos de remessa para cobrança**: 113.01 Acessar, **113.03 Registrar no banco**, **113.04 Alterar e prorrogar no banco**, **113.05 Configurar o convênio** (novas, também no `PERMISSOES.xml`). Baixa só do boleto: **102.34** (já existia). Consultar a configuração: 101.01.

## Testes

- `npx jest test/financeiro/cobranca_rateio` (rateio de crédito: conferência, corpo da API, Y-50, retorno e lançamentos).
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
- CNAB 240/400 de outros bancos além de Sicoob, Caixa, Bradesco e Sicredi (inclusive o Itaú), Santander, Banco do Brasil e a remessa de pagamentos na estrutura comum: etapas seguintes.
