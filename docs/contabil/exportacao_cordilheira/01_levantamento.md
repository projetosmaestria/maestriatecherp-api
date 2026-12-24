# Exportação contábil (Cordilheira) no SAX Web: levantamento

- **Data:** 23/12/2026
- **Fontes:** desktop `../newsax` (develop): `CONTABIL/forms_consulta/u_ConsultaExportacaoContabil.pas`, `CONTABIL/data_module/u_dm_exportacaocontabil.pas`, `IMOBILIARIA/forms_filtro/u_FiltroGeracaoCordilheira.pas`, `RELATORIO/arquivos_de_relatorio/relatorioExportacaoContabil.fr3`; chamados 48423 e 51393; contagens numa cópia de base de cliente no servidor de testes, só leitura.
- **Situação:** decisões 1 a 12 aprovadas em 24/12/2026; banco e geração na API prontos (`services/contabil/cordilheira/`). Faltam rotas, tela, relatório e ZIP.

## Como o desktop faz

- Lista de lotes de exportação (`contabil_lote_exportacao`) com Novo, Alterar (gera de novo) e Excluir. Sem permissão e sem controle de empresa liberada.
- Geração: empresa, período, pasta, nome do arquivo e "Prévia" ou "Definitivo". Leva os lançamentos com `DEB_CRE = 'D'`, `LOTE_EXPORTACAO = 0` e data do lote contábil no período, na ordem de `ID_MVTO`, e grava neles o número do lote.
- Nome: `LOTD<lote com 5 dígitos>_<CNPJ>.TXT`, editável. O cliente que usa acrescenta a sigla da empresa e o dia.
- Relatório "Lote exportação contábil": lançamentos do lote e resumo por conta de débito e de crédito.

### Arquivo (posições fixas)

| Linha | Conteúdo (tamanho) |
|---|---|
| C | `C`, `M`, data da geração ddmmaaaa (8), total × 100 (15), descrição (20, cortada), `OUT`, brancos (10), `L`, CNPJ (14), brancos (22), sequência `00000` (5): 100 posições |
| L | `L`, data do lançamento (8), conta de débito (6), conta de crédito (6), histórico (3), texto (25), valor × 100 (15), `000`, brancos (28), sequência (5), brancos (91), `000000`, brancos (335): 532 posições |
| H | `H`, continuação do texto (50), brancos (44), sequência (5): 100 posições; até duas por lançamento |

Contas e histórico saem pelo código relacional (`plano_contabil.COD_RELACIONAL`, `contabil_historico.COD_RELACIONAL`).

### Defeitos do desktop

1. "Definitivo" não encerra o lote: o STATUS nunca vira `E`, então o lote já enviado continua podendo ser alterado e excluído.
2. "Prévia" marca os lançamentos como exportados, igual ao definitivo.
3. Conta ou histórico sem código relacional sai como `000000`/`000`, sem aviso; código com letra derruba a geração.
4. O texto do histórico depois da posição 125 se perde (a quarta parte é somada à terceira e cortada em 50).
5. Quebra de linha no histórico não é retirada (procura o texto `#13`) e pode partir a linha do arquivo.
6. Alterar um lote solta os lançamentos antes de conferir se há movimento no período; se não houver, o lote fica vazio.
7. A geração não usa transação; duas gerações ao mesmo tempo podem levar os mesmos lançamentos.
8. A última exportação definitiva é gravada em `contabil_param_imobiliaria`, que só existe para empresa com parâmetros da Imobiliária.

## Uso (servidor de testes, cópia de 14/12/2026)

3.489 lotes desde 01/2020, todos com STATUS `A`; de 29 a 53 por mês em 2026, em 3 empresas. Os últimos são de um dia por arquivo.

## Revisão do banco

- `contabil_lote_exportacao`: só a chave primária. `contabil_lote_mvto.LOTE_EXPORTACAO`: sem índice; `0` é "não exportado", sem chave estrangeira.
- Lote e Lançamentos do SAX Web já voltam `LOTE_EXPORTACAO` para 0 quando um lançamento exportado é alterado.
- Falta medir na base do cliente: contas e históricos sem código relacional, textos acima de 125 posições, lançamentos sem uma das contas e lotes sem lançamentos.

## Decisões (aprovadas em 24/12/2026)

1. Lista de lotes no padrão das telas (prévia, filtro avançado, colunas, exportação), em Contábil e Escrita > Exportação.
2. A prévia mostra lançamentos, totais e problemas sem marcar nada.
3. Gerar cria o lote e marca os lançamentos numa transação; duas pessoas não levam os mesmos.
4. Encerrar é ação separada. Lote encerrado não é refeito nem excluído; reabrir exige permissão própria. Os lotes antigos ficam abertos.
5. Bloqueia a conta sem código do Cordilheira, com letra ou acima de 6 posições, e leva ao cadastro. Histórico sem código só avisa.
6. Tira as quebras de linha do histórico e avisa acima de 125 posições. Terceira linha H só se o contador confirmar que o Cordilheira aceita.
7. Formato idêntico ao do desktop, conferido byte a byte nos casos sem os defeitos.
8. Vários dias e empresas de uma vez: um arquivo por dia e empresa, em ZIP.
9. Nome `LOTD<lote>_<CNPJ>.TXT`, com sigla da empresa e dia opcionais.
10. Lançamento alterado depois de exportado volta para a fila, com o aviso "já enviado no lote X".
11. Banco: arquivo, quantidade, total e quem encerrou; índice pelo lote. O desktop continua funcionando, mas não respeita o encerramento da web.
12. Permissão nova (consultar, gerar, excluir, encerrar, reabrir, relatórios), só empresas liberadas, e o relatório do lote com o resumo por conta.

## Como ficou na API

- `leiaute.js`: monta as linhas e os bytes (Windows-1252, CRLF). `conferencia.js`: erros e avisos. `envios.js`: guarda o que foi em cada lote. `index.js`: prévia, gerar, refazer, encerrar, reabrir, excluir e arquivo.
- Banco: `scripts_banco/script_exportacao_cordilheira.sql`. O que foi enviado fica em `contabil_lote_exportacao_envio`, sem coluna nova em `contabil_lote_mvto`.
- Antes de alterar ou recalcular um lançamento exportado, `lote.js`, `lancamento.js` e `lote_recalculo.js` guardam o envio, inclusive dos lotes gerados no desktop.
- Código de histórico com letra ou acima de 3 posições bloqueia: com letra o desktop dava erro; grande, deslocava a linha.
- Também bloqueiam: lançamento sem conta, valor negativo, empresa sem CNPJ e arquivo com mais de 99.999 linhas.
- O dia só entra no nome do arquivo de um dia. Sigla e dia ficam em Empresas > Parâmetros da empresa.
- Até 366 dias e 200 arquivos por vez.
- Refazer sem movimento no período não esvazia o lote.
- Encerrar atualiza a última exportação em `contabil_param_imobiliaria`, como o "Definitivo" do desktop. Reabrir não desfaz isso.
- Lote gerado ou refeito no desktop não tem arquivo guardado: a data da geração do arquivo é diferente da do lote.

## Pendente

- Medir na base do cliente as contas e os históricos sem código e os textos acima de 125 posições.
- Do contador: um arquivo aceito pelo Cordilheira e a resposta sobre a terceira linha H.
