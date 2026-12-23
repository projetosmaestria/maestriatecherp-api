# Bloco 1 informado na tela e conta de energia (etapa 4c, entrega 4)

23/12/2026. Sem chamado: Refatoração. Decisões 10, 11 e 13 de `bloco_k_uf.md`. O desktop não gera o 1100 (comentado) nem o
1400 (só marcava o indicador do 1010), e deixa em branco a classe de consumo e o tipo de ligação da energia.

## Exportação (1100 e 1105)

- Opção `exportacoes` da janela "Gerar arquivo": uma linha por declaração averbada no mês, com as notas ligadas a ela.
- Notas para escolher: as próprias válidas com CFOP 7 dos últimos 12 meses até o fim do período (`notas_exportacao` de `GET /opcoes`).
- Um 1105 por nota e produto com CFOP 7; o produto entra no 0200. O 1010 leva `IND_EXP = S`.
- País: 3 algarismos do SISCOMEX, que são o 2º, o 3º e o 4º do código do BACEN com 5 (01058 = 105, 02496 = 249).
  A tela sugere pelo cadastro do cliente da primeira nota.
- Bloqueiam: DU-E fora do formato (2 algarismos, BR e 10 algarismos), DE sem RE, data depois do fim do período, país vazio ou
  Brasil, sem nota, nota sem chave ou sem produto de exportação, declaração repetida.
- Avisam: averbação antes do período, exportação indireta (o 1110 não é gerado) e nota de exportação do mês sem declaração.

## Valor agregado por município (1400)

- Opção `valoresAgregados`: item (código da tabela do estado ou produto), município e valor. O 1010 leva `IND_VA = S`.
- Bloqueiam: item, município ou valor faltando, município de outro estado, item repetido no mesmo município e, em SC, código de
  produto (o Guia só aceita a tabela do estado).
- O sistema não calcula o valor: quem informa é o contador.

As duas listas ficam em `sped_geracao.OPCOES`, sem tabela nova. Ao gerar de novo o mesmo período, voltam preenchidas com o que
foi informado no último arquivo.

## Conta de energia (C500)

- Parâmetros da empresa `sped_energia_classe` e `sped_energia_ligacao` (padrão `NAO_INFORMAR`, campo em branco).
- `COD_CONS`: modelos 06 e 28. `TP_LIGACAO`: só o 06. O Guia proíbe os dois na NF3e (66), e a água (29) usa outra tabela.
- `FIN_DOCE`: só no modelo 66, pelo que está em `cad_nf3e`; sem registro, 1 (normal). Substituição (2) gera aviso.
- Fora: grupo de tensão, valor por conta e notas de crédito e débito de 2027.

## Conferência

- engepad (só leitura), empresa 1 de 07 a 09/2026 e empresa 2 em 09/2026: sem as opções, arquivo idêntico ao de antes. Com os
  parâmetros de energia, só os C500 do modelo 06 mudam (7 contas). A base não tem exportação nem NF3e.
- demo, 11/2026: arquivo com 1100, 1105, 1400 e conta de energia. Falta validar no PVA.
