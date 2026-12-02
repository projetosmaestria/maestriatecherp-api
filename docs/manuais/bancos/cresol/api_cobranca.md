# Cresol (133) — API de cobrança (Governar TI)

Levantamento de 02/12/2026 para o perfil `services/financeiro/cobranca_bancaria/bancos/cresol.js`. **Não há documentação
oficial pública**: a página de documentação de homologação (`api-dev.governarti.com.br/swagger-ui`) abre sem a URL da
especificação. As fontes abaixo são o SAX desktop (que já registra na Cresol pela API) e o ACBr público. Pedir à Cresol /
Governar TI a documentação oficial e um usuário de homologação antes do piloto.

## Fontes

| Fonte | O que confirma |
|---|---|
| `../newsax` (develop): `_Shared/u_dm_boleto.pas`, `FINANCEIRO/ImprimeDuplicatas.pas`, `FINANCEIRO/uValidadorBancoCresol.pas`, `_Shared/enumerados/uEnumTipoStatusCresolAPI.pas` | Campos do tipo de recebimento (`INTEGRACAO_CRESOL_ATIVO`, `USUARIO_CRESOL`, `SENHA_CRESOL`, `HOMOLOGACAO_CRESOL`), escopo `read`, id gravado em `ct_receb.CRESOL_ID` (e `BOLETO_API_ID`), consulta dos liquidados para baixar, situações da API, carteira 09, modalidade 001, nosso número de 11 dígitos |
| ACBr (github.com/frones/ACBr, commit 2e5c1134): `Fontes/ACBrBoleto/WS/ACBrBoletoW_Cresol.pas` e `ACBrBoletoRet_Cresol.pas` | Endereços, token, rotas, corpo do registro, filtros e paginação da consulta, campos da resposta |
| Base estefani (241, cópia até 18/11/2026) | 3 tipos Cresol (5, 8, 36), ~3.850 boletos em 180 dias; DV do nosso número conferido em 3.502 de 3.502 |

## Endereços

| | Produção | Homologação |
|---|---|---|
| API | `https://cresolapi.governarti.com.br` | `https://api-dev.governarti.com.br` |
| Token | `https://cresolauth.governarti.com.br/auth/realms/cresol/protocol/openid-connect/token` | `https://auth-dev.governarti.com.br/auth/realms/cresol/protocol/openid-connect/token` |

## Autenticação

OAuth2 `grant_type=password` (form): `client_id` e `client_secret` **do aplicativo** (iguais para todos os integradores,
publicados no ACBr; no SAX Web ficam em `COBRANCA_CRESOL_APP_ID`/`COBRANCA_CRESOL_APP_SECRET`, fora do código),
`username`/`password` **do cooperado** (um par por tipo de recebimento) e `scope=read`. Sem certificado. Chamadas com
`Authorization: Bearer`.

## Rotas

| Operação | Rota | Observação |
|---|---|---|
| Registrar | `POST /titulos/` | Corpo = **lista** com um título; resposta = lista com `id`, `nossoNumero`, `linhaDigitavel`, `codigoBarras` |
| Consultar um | `GET /titulos/{id}` | Pelo id da Cresol (não pelo nosso número) |
| Consultar vários | `GET /titulos?status=&dt_vencimento_ini=&dt_vencimento_fim=&dt_processamento_ini=&dt_processamento_fim=&page=&size=` | Paginado: `{ content, number, last, totalElements }` |
| Alterar | `PUT /titulos/{id}` `{ "dtVencimento": "AAAA-MM-DD" }` | **Só o vencimento** (o ACBr não altera valor, desconto nem juros) |
| Baixar | `PUT /titulos/{id}/operacao/baixar` | |

Situações: `EM_ABERTO`, `EM_PROCESSAMENTO`, `LIQUIDACAO_EM_PROCESSAMENTO`, `LIQUIDADO`, `BAIXADO_MANUALMENTE`,
`BAIXADO_DECURSO_DE_PRAZO`, `BAIXADO_PROTESTADO`, `REJEITADO`. **Sem Pix no boleto e sem aviso de pagamento (webhook).**

## Corpo do registro (como o ACBr)

`idEmissao` 2 (beneficiário emite), `idEspecie` 2 (DM), `tipoPagador` "0" CPF / "1" CNPJ, `docPagador`, `pagadorNome` (50),
`pagadorEndereco`, `pagadorEnderecoNumero`, `pagadorBairro`, `pagadorCep` (número), `pagadorCidade`, `pagadorUf`,
`numeroDocumento`, `dtVencimento`, `dtDocumento`, `valorNominal`, `nossoNumero` (11 dígitos), `valorDesconto`,
`cdTipoJuros` (`ISENTO` | `VALOR_FIXO` | `VALOR_PERCENTUAL`) + `valorJuros`, `cdTipoMulta` (idem) + `valorMulta`,
`nrProtestoDias`. O SAX Web manda juros como `VALOR_FIXO` com o valor por dia (como o desktop) e multa como `VALOR_PERCENTUAL`.

Na consulta, cada título traz `ocorrencias`: `tipo` "C" = liquidação (`dtOcorrencia`, `dtCredito`, `valor`) e "D" = débito
de tarifa. Erros: `{ code, message }` (às vezes em lista).

## Nosso número

Carteira `09` + 11 dígitos + DV módulo 11 com pesos 2 a 7 da direita para a esquerda sobre carteira + número; resto 0 →
"0", resto 1 → "P", senão 11 − resto. Gravado em `ct_receb.NUM_BLOQUETO` como `0900000000738-5` (ou `...-P`).

## Pontos a confirmar na homologação

1. Se `dt_processamento_*` filtra pela data da liquidação/baixa (a conferência do SAX Web usa esses filtros; o desktop
   filtrava pela data de registro). Se a API ignorar o filtro, a conferência lê até 50 páginas de 100 por situação.
2. `VALOR_FIXO` de juros é valor por dia? (o desktop manda assim; na estefani 0,0333% ao dia).
3. Formato do `nossoNumero` na resposta (com ou sem carteira e DV — o SAX Web aceita os dois).
4. Campos de data da baixa nas situações `BAIXADO_*` (o SAX Web usa `dtBaixa`, `dtProcessamento` ou `dtUltimaAlteracao`).
5. Limite de chamadas por segundo (o SAX Web usa 5/s).
