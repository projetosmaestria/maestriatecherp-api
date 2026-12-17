# Sicredi: cobrança CNAB 400 (remessa e retorno)

Resumo do que o SAX Web usa do manual oficial `sicredi_cobranca_cnab400_v3.0_2026-02.pdf` (versão 3.0, fevereiro/2026), baixado em
16/12/2026 de <https://www.sicredi.com.br/media/produtos/filer_public/2026/03/12/manual_cnab_400_30.pdf>. Em caso de dúvida, vale o PDF.
Código: `services/financeiro/cobranca_bancaria/bancos/sicredi.js` (nosso número e código de barras) e `sicredi_cnab400.js` (arquivos).
Linhas de 400 posições, CRLF, maiúsculas sem acento. Posições a partir de 1, inclusivas.

## Nosso número e código de barras

- `AA/BNNNNN-D`: ano (2) + byte de geração (2 a 9; o 1 é da cooperativa) + sequencial (5) + DV.
- DV: módulo 11, pesos 2 a 9, sobre cooperativa (4) + posto (2) + beneficiário (5) + ano + byte + sequencial; resultado 10 ou 11 = 0.
- Gravado como o desktop: `26/203679-7`. `tip_rece.PROX_NOSSO_NUM` guarda só o sequencial; o número completo (`26203679`) fica em
  `cobranca_titulo.NOSSO_NUMERO`. Quando o sequencial passa de 99999, recomeça em 1 e pula os já usados no ano.
- Cooperativa e posto saem da agência da conta movimento, que **precisa** estar como `cooperativa.posto` (ex.: `0165.02`).
- Campo livre (25): `1` + `1` (carteira simples) + nosso número com DV (9) + cooperativa (4) + posto (2) + beneficiário (5) + `1` + `0` + DV módulo 11.

## Remessa

Nome do arquivo: `CCCCCMDD.nnn` (beneficiário, mês 1 a 9/O/N/D, dia e número da remessa).

**Header (0):** 27–31 beneficiário · 32–45 CNPJ · 77–79 `748` · 95–102 data AAAAMMDD · 111–117 número da remessa · 391–394 `2.00` · 395–400 sequencial.

**Detalhe (1), um por comando:**

| Posição | Conteúdo no SAX Web |
|---|---|
| 2–4 | `AAA`: com registro, carteira simples, impressão normal |
| 17–20 | `AAAB`: moeda real, desconto e juros em valor, multa em percentual |
| 21–28 / 29–36 | Início dos juros / da multa (AAAAMMDD) |
| 48–56 | Nosso número com DV |
| 63–70 | Data da instrução |
| 72 / 74 | `N` (não postar) / `B` (a empresa imprime) |
| 93–96 | Percentual da multa |
| 109–110 | Instrução: 01 cadastro, 02 pedido de baixa, 06 vencimento |
| 111–120 | Seu número (10) |
| 121–126 / 127–139 | Vencimento / valor |
| 149 | Espécie: A DMI, B DR, C NP, D NPR, E NS, G RC, H LC, I ND, J DSI, K outros |
| 157–160 | `06` e os dias para protestar, ou zeros |
| 161–173 | Juros: valor por dia |
| 174–192 | Data limite e valor do desconto |
| 193–196 | `06` e os dias para negativar, ou zeros |
| 219–334 | Pagador: tipo (1 CPF, 2 CNPJ), documento, nome, endereço, CEP |

**Trailer (9):** 3–5 `748` · 6–10 beneficiário · 395–400 sequencial.

## Retorno

Header: 27–31 beneficiário, 95–102 data, 111–117 número. Detalhe (1), lido em `eventoDe`: nosso número (48–62), ocorrência (109–110), data
(111–116), seu número (117–126), vencimento (147–152), valor (153–165), despesas e custas (176–201), abatimento, desconto, valor pago
(254–266), juros e multa (267–292), até 5 motivos (319–328) e data do crédito (329–336).

| Ocorrência | O que o SAX Web faz |
|---|---|
| 02 | Boleto registrado |
| 03, 24, 27, 30, 32 | Rejeição, com os motivos |
| 06, 15, 17 | Baixa o título pelo valor pago |
| 07 | Só informa: é intenção de pagamento, a baixa vem na liquidação |
| 09, 10 | Boleto baixado no banco (o título segue a "Ação ocorrência 09" do tipo) |
| 12, 13, 14, 19, 20, 33, 34 | Alteração confirmada (19 com `D` na posição 295 = desprezada) |
| 23 | Título em cartório |
| 28 | Tarifa: despesas + custas |

## Decisões e limites

- **Não há instrução para alterar o valor.** Mudou o valor do título: a próxima remessa leva a baixa do boleto atual e um boleto novo, com outro
  nosso número (`registro.substituirPorArquivo`), e o sino avisa para enviar o boleto novo ao cliente.
- O arquivo não tem marca de teste nem prazo de baixa automática; a tela esconde os dois campos.
- O manual pede vencimento pelo menos 7 dias depois da emissão. O SAX Web não bloqueia: quem decide é o banco.
- Protesto e negativação não vão juntos no mesmo boleto (vale o protesto). Prazo mínimo de 3 dias.
- O registro 2 (mensagens) e o boleto híbrido com QR Code Pix (registro 8 do retorno) não são usados.
- Documento com mais de 10 caracteres é encurtado sem os zeros e o prefixo (`NE-000012345/01-02` → `12345/1-2`).
