# Pagamentos por remessa (Sicredi por CNAB 240, Sicoob pela API)

Financeiro > Pagamentos > Pagamentos por remessa (permissão 1024). O título a pagar autorizado vai ao banco já agendado
para a data de pagamento; o retorno do banco confirma o agendamento, o pagamento (com baixa automática) ou a recusa.

- Serviço: `services/financeiro/remessa_pagamento/index.js` (regras), `cnab240_sicredi.js` (gerador e leitor do arquivo,
  puro), `boleto.js` (linha digitável, código de barras, fator de vencimento), `dias_uteis.js` (feriados nacionais e
  dia útil), `cron.js` (rotina de segunda a sexta, 6h30 e 11h30; canal API a cada 10 minutos, das 7h às 21h).
- Canal API (Sicoob): `envio_api.js` (envio, consulta, cancelamento e conferência), `sicoob_api.js` (cliente das quatro
  APIs, sem banco de dados), `convenio_api.js` (credenciais cifradas). Ver "Canal API" abaixo.
- Rotas: `routes/financeiro/pagamento_remessa.js` (`/pagamento_remessa`); controller `controllers/financeiro/pagamento_remessa.js`;
  filtro avançado e colunas da listagem em `pagamento_remessa_filtros.js`.
- Banco: `scripts_banco/script_pagamento_remessa.sql`, `script_ct_pagar_gatilhos.sql`, `script_bancos_ispb.sql`,
  `script_pagamento_remessa_permissoes.sql`, `script_pagamento_sicoob_api.sql` (canal API).
- Manual: `docs/manuais/bancos/sicredi/` (PDF v1.4 e a transcrição com os pontos ambíguos) e
  `docs/manuais/bancos/sicoob/pagamentos_api.md`.
- Testes: `test/financeiro/cnab240_sicredi.test.js` (layout), `pagamento_sicoob_api.test.js` (API contra o simulador),
  `pagamento_remessa_api.test.js` (permissões e as travas do "Conferir no banco") e o roteiro de ponta a ponta na demo (convênio, PIX, TED,
  boleto, pendências, trava, retorno com agendado/pago/recusado, retorno repetido, cancelamento 999, descarte e NSA).

## Fluxo

1. **Convênio** (consulta com 1024.01; gravar, excluir e feriados com 1024.06): conta movimento Sicredi + código do convênio (3 ou 4 dígitos) + tipos de pagamento cujos
   títulos vão por ele (um tipo pertence a um convênio só), liberação (M = o Financeiro libera o lote; A = liberado ao
   gerar), horário de corte, canal (IB = Internet Banking, upload manual; VAN = troca automática, ainda sem transmissão).
2. **Títulos a enviar**: em aberto (sem baixa, sem provisão, fora de agrupamento), do tipo ligado, **autorizados** (AP na
   alçada; nas empresas sem alçada, `LIBERADO_PAGAMENTO = 'S'`), com situação NE, ER ou CA. Forma: boleto informado no
   título → BOLETO (J/J-52; 30 Sicredi, 31 outros bancos); senão chave PIX do fornecedor → PIX (A/B, 45); senão conta →
   CREDITO (Sicredi com até 6 dígitos, 01) ou TED (câmara 018, 41). Data de pagamento = vencimento (próximo dia útil
   quando cai em fim de semana ou feriado). Pendências impedem o envio: sem aprovação, vencido (o Financeiro inclui com
   "pagar hoje"), vence hoje depois do corte, boleto com valor diferente do título, sem dados de pagamento, tipo da chave
   PIX desconhecido, dígito da conta ausente, documento inválido e as regras do manual (conferidas pelo próprio gerador).
3. **Gerar** (1024.02): automática (rotina) leva os prontos; manual (títulos escolhidos) é tudo ou nada (422 com as
   pendências). "Rodar a rotina agora" (no modal Gerar remessa, `POST /rotina`, 1024.02) faz o mesmo que a rotina
   agendada, com o usuário e as empresas liberadas a ele, e audita as remessas geradas. Reserva o próximo NSA do convênio, grava o arquivo e os itens (`DADOS` = o pagamento enviado, usado no
   cancelamento) e marca os títulos como RE. Nome: `CCCCDDSS.REM` (convênio de 4) ou `CCCDDMSS.REM` (de 3).
4. **Liberar e baixar o arquivo** (1024.03): G → L → E (a primeira baixa marca como enviada). Antes de liberar/baixar, a
   remessa é recusada (409) se algum título mudou depois de gerada: descarte e gere de novo. **Descartar** só a remessa
   ainda não enviada e a mais recente do convênio (o NSA volta um número, para não pular a sequência que o banco exige;
   a próxima remessa usa o mesmo número, e a descartada passa a `NSA = -ID` para ceder a chave única).
5. **Retorno** (1024.04): o mesmo arquivo nunca é processado duas vezes (hash). Por "seu número" (`P<título>N<NSA>`):
   BD/BE → AG (agendado); 00/03 → PG e baixa pelo serviço único (`baixarPeloRetornoBancario`: débito na conta do
   convênio na data e valor reais, **sem conciliar** — a conciliação pelo extrato concilia depois; pago a mais = juros, a
   menos = desconto); outros códigos → ER (o título volta a poder ser enviado, com a mensagem do banco); cancelamento
   aceito (BF) → CA.
6. **Cancelar envio** (1024.05): remessa de cancelamento (posições 15–17 = 999) com o pagamento como foi enviado. A
   rotina gera sozinha a dos títulos marcados pelo gatilho.

## Canal API (Sicoob)

O banco da conta do convênio decide o canal (`BANCOS` em `index.js`): 748 = arquivo (IB ou VAN), 756 = API. Títulos,
pendências, remessas, liberação e permissões são os mesmos. O que muda:

- **Sem arquivo**: a remessa se chama `API-000001` e é reconhecida pelo prefixo (`PREFIXO_API`). O NSA é só a contagem.
- **Credenciais** no convênio, cifradas (`PAGAMENTO_CHAVE_CRIPTOGRAFIA`; sem ela, a da cobrança ou a do MD-e): `client_id`
  próprio dos pagamentos e o certificado A1 (enviado ali, o da cobrança ou o da empresa). Não voltam para a tela.
- **Formas**: boleto; PIX por chave; conta corrente Sicoob → transferência entre contas; poupança Sicoob e conta de
  pagamento → PIX por dados bancários; demais contas → TED (exige o ISPB no cadastro de Bancos).
- **Quando sai**: boleto e TED vão ao liberar (o banco agenda). PIX e transferência entre contas saem só no dia, porque
  a API não os cancela depois de enviados. Quando o dia passa sem o envio, o título volta a "Títulos a enviar".
- **Assinatura**: o pagamento só acontece depois que o responsável assina no aplicativo do Sicoob.

| Andamento do título RE | Quando |
|---|---|
| Aguardando liberação | a remessa ainda não foi liberada |
| Na fila do envio | liberado, esperando o dia do pagamento |
| Aguardando assinatura no banco | `AGUARDA_ASSINATURA = 'S'` (avisa no sino) |
| Em processamento no banco | recebido pelo banco |
| Conferir no banco | enviado há mais de 2 minutos e o banco não respondeu |

### Contra o pagamento em dobro

1. **Reserva**: numa transação, o item recebe `CHAVE_ENVIO` só se estava vazia. 2. **Envio**, fora da transação.
3. **Resposta**, em outra transação.

- `NAO_ENVIADO` (sem conexão, autenticação, limite de chamadas): solta a chave e a rotina tenta de novo.
- `RECUSADO`: o título vira ER, com a mensagem do banco. A rotina não repete recusado nem cancelado: alguém reenvia.
- `SEM_RESPOSTA` (tempo esgotado, 5xx, chave repetida): **nunca é reenviado sozinho**. A consulta resolve PIX, boleto e
  TED. A transferência entre contas não tem consulta: o Financeiro olha o extrato e usa "Conferir" (1024.04).
- "Não saiu" libera novo envio. Em PIX, boleto e TED, o servidor consulta antes, e só aceita se o banco disser que o
  pagamento não existe; consulta que falha não libera.

A baixa é a mesma do retorno (`aplicarSituacao` → `baixarPeloRetornoBancario`). TED: o manual não lista as situações, e só
uma palavra inequívoca ("EFETIVADA", "LIQUIDADA"...) dá baixa.

Chamada a banco de verdade só com `PAGAMENTO_BANCARIO_LIBERADO=S` (liberar a cobrança não libera pagar). Demo: simulador
`demo/sicoob_pagamentos_simulado.js`.

## Exportação

XLSX, CSV e PDF (1024.07) levam as remessas selecionadas na grid (`ids`) ou, sem seleção, todas dos filtros.
Fornecedores ganharam no filtro avançado e nas colunas "Tem dados para pagamento" e "Forma de pagamento" (PIX, conta
bancária ou sem dados), além de banco, agência e conta (`controllers/compra/fornecedor_filtros.js`).

## Trava contra pagamento em dobro

`pagamento_titulo.SITUACAO` RE/AG: o gatilho `alcada_ct_pagar_bu` recusa a baixa (valor pago ou caixa) fora da conexão
do retorno (`@pagamento_retorno = 1`) e `pagamento_ct_pagar_bd` recusa a exclusão — vale para o desktop e para a API.
Alterar valor, fornecedor, vencimento, agrupamento ou desfazer a liberação marca `CANCELAR = 'S'`.
Na tela Pagamentos, baixar ou remover um título RE/AG mostra o aviso antes (`avisarSeNoBanco` em
`payments/utils/banco.js`). O motivo do título fica "Cancelamento gerado (aguardando envio ao banco)" até o arquivo da
remessa de cancelamento ser baixado, quando passa a "Cancelamento enviado ao banco".

## Pendências conhecidas

- Homologação com o Sicredi: versão do layout (089/045/040 adotadas pela ocorrência HL) e os pontos ambíguos da seção 8
  da transcrição; arquivo de teste validado pelo banco antes de ativar num cliente.
- Homologação com o Sicoob (piloto ALAC): `client_id` novo, IP fixo do servidor e aprovação dos responsáveis no portal.
  Perguntar: se o 201 da transferência entre contas sai antes da assinatura (se sair, a baixa imediata precisa mudar),
  os códigos de situação da TED, limites e horários de corte, assinatura com um só responsável.
- Sicoob, etapa 2: CNAB 240. Depois: PIX copia e cola, tributos e webhook do PIX.
- Em servidor com várias empresas, o CNPJ precisa estar em `ROTINAS_EMPRESAS` para o envio e a consulta automáticos.
- VAN (transmissão automática), tributos (O/N), PIX QR Code e outros bancos ainda não.
- CNPJ alfanumérico (Receita, a partir de 07/2026): o layout do Sicredi é numérico.
