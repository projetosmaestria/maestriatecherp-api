# BB Pay: link de pagamento do Banco do Brasil

Decisões aprovadas em 23/12/2026 (Rodney). Base no SAX desktop: `uFrmParametroIntegracaoBBpay.pas`, `uFrmBBpay.pas`,
`uIntegracaoBBpay.pas` e `CadTipoRecebimento.pas`. Usa a mesma janela, listagem e baixa do XKEY Pagamentos (`docs/xkey_pagamentos/`).

## O que foi feito

| Parte | Onde |
|---|---|
| Configuração por empresa | `controllers/parametro/integracao_bbpay.js` (tabela `principal.integracao_bbpay`; permissões 1014.01/.03/.06 ou 315.01/.03) |
| Cartão "BB Pay" do tipo de recebimento | `utils/bbpay_campo.js` (`tip_rece.BBPAY*`), só com a integração ligada |
| Comunicação com o banco | `services/financeiro/link_pagamento/bbpay.js` |
| Geração, consulta e baixa | `services/financeiro/link_pagamento/` e `services/financeiro/baixa/link_pagamento.js`; permissão **1027.07** para gerar |
| Banco | `scripts_banco/script_bbpay.sql` (versão 4.4.9.1) |

## Regras

- **Um título por link**, só em Recebimentos. Vários títulos, orçamentos e pedidos ficam com o XKEY Pagamentos ou o PIX Sicredi.
- **Tipo de recebimento do link:** o do título, se tiver o BB Pay; senão, um tipo da mesma empresa que tenha. Convênio, formas e
  validade vêm dele, e a baixa usa esse tipo e a conta dele (`BBPAY_CONTA_PIXBOLETO`).
- **Validade:** em dias, até o fim do último dia; em minutos, a partir da geração. Título vencido também gera.
- **Certificado:** `.crt` e `.key` cifrados no banco (`COBRANCA_CHAVE_CRIPTOGRAFIA` no `.env` da API). O desktop segue com os arquivos
  do computador (`CERTIFICADO_CRT` e `CERTIFICADO_KEY`).
- **Credenciais** nunca voltam para a tela nem vão para o log. O teste de conexão só pede a autenticação.
- **Banco de verdade** só com `COBRANCA_BANCARIA_LIBERADO=S` no `.env` da API.
- **Situações:** 0 aguardando, 1 paga, 800 expirada, 850 abandonada e 900 excluída. Outro código mantém a situação e mostra um aviso.

## Diferenças em relação ao desktop

- Telefone do cliente no lugar de um número fixo.
- Validade do tipo de recebimento no lugar do vencimento do título.
- O link grava `TIPO = 'BBPAY'`, o convênio e o tipo usados, e só ele é atualizado na consulta (o desktop atualizava todos os do título).
- Links gerados pelo desktop (SLUG e APP `0`) são reconhecidos e consultados do mesmo jeito.

## Pendências

- **Validar com credenciais de homologação do Banco do Brasil antes de liberar.** A documentação do banco não foi consultada: campos e
  códigos são os do desktop, e os testes foram só com o simulador. Conferir o código `BILLET` do boleto, a hora do limite e se há
  cancelamento.
- **Excluir no SAX não cancela no banco**, como no desktop.
- **Baixa automática:** na web, só por "Atualizar situação". Levar para a API junto com a do XKEY Pagamentos.

Demo: `demo/bbpay_simulado.js` (porta 3078) e `demo/dados/bbpay.js`. Testes: `test/financeiro/link_pagamento_bbpay.test.js` e
`test/parametro/integracao_bbpay.test.js`.
