# Itaú (341): APIs de boletos (Cash Management v2, boleto com Pix, consulta e francesinha)

Levantado do SAX desktop (`u_dm_boleto.pas`) e do ACBr público (`ACBrBoletoW_Itau_API.pas`, `ACBrBoletoRet_Itau_API.pas` e
`ACBrBancoItau.pas`, commit 201e3289), em 05/12/2026. A documentação oficial (https://devportal.itau.com.br) exige cadastro e é
conferida na homologação com o cliente. Implementação: `services/financeiro/cobranca_bancaria/bancos/itau.js`; simulador
`demo/itau_simulado.js`.

## Endereços (produção)

| API | Endereço |
|---|---|
| Token | `https://sts.itau.com.br/api/oauth/token` |
| Registro, alteração e baixa | `https://api.itau.com.br/cash_management/v2` |
| Registro com Pix (bolecode) | `https://secure.api.itau/pix_recebimentos_conciliacoes/v2` |
| Consulta | `https://secure.api.cloud.itau.com.br/boletoscash/v2` |
| Francesinha (movimentos) | `https://boletos.cloud.itau.com.br/boletos/v3/francesas` |

Sandbox: `https://sandbox.devportal.itau.com.br/...` (ver `URLS.T` no adaptador) com token em `https://devportal.itau.com.br/api/jwt`.

## Autenticação

- OAuth2 `client_credentials` (`grant_type`, `client_id`, `client_secret` no corpo) com TLS mútuo: certificado dinâmico emitido
  pelo próprio Itaú para a credencial, em `.crt` + `.key`.
- Toda chamada leva `x-itau-apikey` (= client_id) e `x-itau-correlationID` (UUID novo).

## Operações

| Operação | Chamada |
|---|---|
| Registrar | `POST {cash_management}/boletos` com o corpo dentro de `data` |
| Registrar com Pix | `POST {pix}/boletos_pix` sem `data`, com `dados_qrcode.chave` (chave Pix da conta) |
| Vencimento | `PATCH {cash_management}/boletos/{id_beneficiario}{carteira}{nosso número 8}/data_vencimento` `{ data_vencimento }` |
| Valor | `PATCH .../valor_nominal` `{ valor_titulo }` |
| Baixa | `PATCH .../baixa` `{}` |
| Consultar | `GET {consulta}/boletos?id_beneficiario&codigo_carteira&nosso_numero&view=specific` |
| Movimentos | `GET {francesas}/{id_beneficiario}/movimentacoes?data&numero_carteira&tipo_movimentacao=liquidacoes|baixas` (+ `tipo_cobranca=bolecode` para os pagos por Pix), paginado |

Sem PDF pela API (a 2ª via é a do SAX Web, com a mesma linha digitável). Sem aviso de pagamento (webhook) nesta etapa: a
conferência lê a francesinha de cada dia desde a última conferência.

## Formatos

- `id_beneficiario`: agência (4) + conta (7) + dígito da conta (1) = 12 números.
- Valores em centavos com 17 dígitos (`00000000000150050` = R$ 1.500,50); percentuais com 12 dígitos e 5 casas (`000000200000` = 2%).
- Juros: `93` valor por dia (ou `05` isento); multa: `02` percentual (ou `03` isento); desconto `01` valor fixo até a data.
- `etapa_processo_boleto: "efetivacao"`; `codigo_canal_operacao: "API"` no boleto sem Pix.

## Nosso número

8 dígitos, gerado pelo SAX Web (sequência `PROX_NOSSO_NUM` do tipo). DAC módulo 10 sobre agência (4) + conta (5) + carteira (3) +
nosso número (8); nas carteiras 126, 131, 146, 150 e 168, só carteira + nosso número. Exemplo do manual: agência 0057, conta
12345, carteira 110, nosso número 12345678 → DAC 8. Gravado em `ct_receb.NUM_BLOQUETO` como `NNNNNNNN-D`.

## Francesinha → baixa

Liquidação: valor pago = valor do título + acréscimo − decréscimo; tarifa = valor pago − líquido lançado (quando menor).
Baixa: motivo genérico "Baixa no Itaú".

## A confirmar na homologação

1. Formato do `NUM_BLOQUETO` que o desktop grava (com ou sem carteira na frente).
2. Se a francesinha do bolecode traz as mesmas liquidações da francesinha comum (o SAX Web não baixa duas vezes: a chave do evento é nosso número + data + valor).
3. Cálculo da tarifa pelo líquido lançado.
4. Aviso de pagamento por webhook (existe no Itaú, ainda não implementado).
