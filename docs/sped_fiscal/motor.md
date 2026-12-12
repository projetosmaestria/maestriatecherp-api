# SPED Fiscal: motor na API (etapa 2)

Levantamento do gerador do desktop registro a registro em `levantamento_gerador_desktop.md` (fluxo, registros com as
linhas do `.pas`, regras por UF, 32 defeitos e lacunas). Decisões aprovadas em 12/12/2026, todas como recomendadas.

## Decisões

1. **Escopo**: blocos 0, B, C (C100, C101, C110, C113, C120, C170, C176 básico, C190, C195, C197, C500, C590, C591),
   D (D100, D190, D500, D590), E (E100–E116, E200–E250, E300–E316, E500–E520), H, 1 (1001, 1010, 1700, 1710,
   1900–1926) e 9. G, K, 1400, 1601, C180–C186 e os ajustes especiais de SC (TTD 478), RS (importação/antecipação) e
   PR (1.603) ficam para a etapa 4.
2. **Leiaute por versão em tabela** (`sped_leiaute`): registro, ordem, campo, tipo, tamanho, decimais,
   obrigatoriedade, versão inicial e final. A versão é escolhida pela **data inicial do período** (vigência), não pelo
   ano.
3. **Em memória, sem efeitos colaterais**: o motor lê o espelho fiscal e os cadastros; não grava `spdf*`,
   `mvto_produtos_espelho`, `reg205`, `inventarios`, `k200` nem `GEROU_SPED`.
4. **Geração guardada** em `sped_geracao` (empresa, período, finalidade, perfil, versão, opções, usuário, data,
   arquivo fora da pasta pública, SHA-256, totais por registro, situação). O `cad_sped` do desktop não é alterado.
5. **Teste dourado**: TXT de jul–set/2026 (filiais 1 e 2 da engepad) pedidos ao cliente/contador, comparados registro a
   registro com normalização; enquanto não chegam, as `spdf*` de jul–set/2026 servem de referência intermediária
   (C100, C170, C190, 0150). O arquivo da web é validado no PVA.
6. **Defeitos do desktop corrigidos no motor** (itens 1–23 do levantamento), com a lista de divergências aceitas
   (registro, campo e motivo) no teste dourado.
7. **Validação prévia** com bloqueios e avisos: período não sincronizado no espelho, participante sem cidade IBGE ou
   documento, CFOP × entrada/saída, CST × regime, nota sem itens, total da nota × soma dos C190, chave inválida,
   inutilização fora do período, unidade C170 × 0200 × 0220, produto sem NCM, modelo 01 que seria omitido, CT-e sem
   participante.
8. **Ajustes por UF numa tabela** (código do ajuste, registro de destino, base, percentual, CFOP, vigência) — a tabela
   entra na etapa 4 com os casos de SC, RS e PR.
9. **Obrigações a recolher** (E116, E250, E316, 1926): código de receita e regra de vencimento (dia do mês seguinte)
   por empresa, nos parâmetros da empresa.
10. **Finalidade "Substituto"** só quando já existe a original do período; as duas ficam guardadas.
11. `sped_fiscal_creditos` e `sped_ajuste_beneficio` continuam como regras, aplicadas em memória; tela de cadastro no
    SAX Web (etapa 3).
12. **IBS/CBS no VL_DOC** conforme o leiaute 021, coberto por notas de 2027 no demo.
13. **Geração em segundo plano** com aviso no sino; arquivo guardado sem prazo; uma geração por empresa e período de
    cada vez.
14. **Nova "Original" bloqueada** quando o período já tem uma transmitida; o histórico não é apagado.
15. **Bloco H**: H010 dos itens do inventário na unidade do 0200; H020 só para MOT_INV 02–05; inventário de 31/12 na
    EFD de fevereiro com DT_INV 31/12.

## Partes

| Parte | Conteúdo |
|---|---|
| 2a | Tabelas `sped_leiaute` (020 e 021) e `sped_geracao`; escritor (formatação, contagem, bloco 9); bloco 0 e B |
| 2b | Blocos C e D |
| 2c | Blocos E, H e 1; validação prévia; parâmetros das obrigações; geração em segundo plano; teste dourado |

Pontos a conferir no Guia Prático 3.2.x antes de codificar cada parte: códigos de ajuste do E110/1900, E200 da UF do
informante, E310/E316 (DIFAL/FCP origem × destino), obrigatoriedade do C191 e do 1601 em 2027.
