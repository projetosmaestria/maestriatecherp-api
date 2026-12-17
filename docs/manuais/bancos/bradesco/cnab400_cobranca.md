# Bradesco: cobrança CNAB 400 (remessa e retorno)

Resumo do que o SAX Web usa do manual oficial `bradesco_cobranca_cnab400_2023-03.pdf` (março/2023), baixado em 16/12/2026 de
<https://banco.bradesco/assets/pessoajuridica/pdf/mpo_arquivos_layout_400P.pdf>. Em caso de dúvida, vale o PDF.
Código: `services/financeiro/cobranca_bancaria/bancos/bradesco.js` (nosso número e código de barras) e `bradesco_cnab400.js` (arquivos).
Linhas de 400 posições, CRLF, maiúsculas sem acento. Posições a partir de 1, inclusivas.

## Nosso número e código de barras

- 11 dígitos + DV módulo 11, pesos 2 a 7, sobre carteira (2) + número (11). Resto 1 = `P`; resto 0 = `0`.
- Gravado como o desktop: `09/00000000003-8`.
- Campo livre (25): agência sem DV (4) + carteira (2) + nosso número sem DV (11) + conta sem DV (7) + `0`.

## Remessa

Nome do arquivo: `CBDDMMnn.REM` (`.TST` em homologação), sem repetir no dia; `nn` = dois últimos dígitos do número da remessa.

**Header (0):** 27–46 código da empresa no Bradesco (20, o "cedente" do desktop) · 47–76 nome · 77–79 `237` · 95–100 data DDMMAA · 109–110 `MX` · 111–117 número da remessa · 395–400 sequencial.

**Transação (1), um por comando:**

| Posição | Conteúdo no SAX Web |
|---|---|
| 21–37 | `0` + carteira (3) + agência (5) + conta (7) + DV da conta |
| 38–62 | Controle do participante: código do título no SAX |
| 66 / 67–70 | `2` e o percentual da multa, ou `0` |
| 71–82 | Nosso número (11) + DV |
| 93 / 94 | `2` (a empresa emite o boleto) / `N` |
| 109–110 | Ocorrência: 01 entrada, 02 pedido de baixa, 06 vencimento, 20 valor |
| 111–120 | Número do documento (10) |
| 121–126 / 127–139 | Vencimento / valor |
| 148–149 | Espécie: 01 DM, 02 NP, 03 NS, 05 RC, 10 LC, 11 ND, 12 DS, 99 outros |
| 157–160 | Instrução (só na entrada) e dias: 06 protestar, 07 negativar, 18 decurso de prazo |
| 161–173 | Juros: valor por dia |
| 174–192 | Data limite e valor do desconto |
| 206–218 | Abatimento |
| 219–394 | Pagador: tipo (01 CPF, 02 CNPJ), documento, nome, endereço, CEP |

**Trailer (9):** 395–400 sequencial.

## Retorno

Header: 77–79 banco, 27–46 código da empresa, 109–113 número do aviso. Detalhe (1), lido em `eventoDe`: nosso número, ocorrência
(109–110), data (111–116), vencimento, valor, despesas, custas, abatimento, desconto, valor pago (254–266), juros (267–279), data do crédito
(296–301) e até 5 motivos de 2 posições (319–328).

| Ocorrência | O que o SAX Web faz |
|---|---|
| 02 | Boleto registrado (a tarifa informada aqui não é lançada; só a 28) |
| 03, 24, 27, 30, 32 | Rejeição, com os motivos |
| 06, 15, 17 | Baixa o título pelo valor pago |
| 09, 10 | Boleto baixado no banco (o título segue a "Ação ocorrência 09" do tipo) |
| 12, 13, 14, 19, 20, 33, 34 | Alteração confirmada |
| 23 | Título em cartório |
| 28 | Tarifa: despesas + custas |
| 22 | Pagamento cancelado: só avisa; o estorno da baixa é manual |

## Decisões e limites

- Só cabe **uma** instrução automática na entrada: protesto, depois negativação, depois decurso de prazo. Protesto e negativação: mínimo de 3 dias.
- A multa só vai em percentual.
- O registro 2 (mensagens) não é enviado: ele só serve para boleto emitido pelo banco. O QR Code Pix não é usado.
- Documento com mais de 10 caracteres é encurtado sem os zeros e o prefixo (`NE-000012345/01-02` → `12345/1-2`).
