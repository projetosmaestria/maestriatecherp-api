# Geração do Arquivo NOTFIS — levantamento e decisões (14/12/2026)

Telas do SAX desktop: **Compras > Arquivos Transportadora > Arquivo NOTFIS**
(`_Shared/uFrmConsultaGeracaoNotfis.pas`, lista dos arquivos gerados, e `_Shared/uFrmGeracaoArquivoNotfis.pas`,
filtro e geração; abertas por `u_menucompra.pas` `MenuArquivosNOTFISClick`; permissão 694.01, "Arquivo NOTFIS", na
árvore em *Aba Venda e Faturamento > Compra > Arquivos Transportadora*). O arquivo é montado pelo componente
`ACBrEDINotaFiscais` (`ACBr/Fontes/ACBrTXT/ACBrEDI/ACBrEDINotaFiscal.pas`), versões 3.1 e 5.0.

O NOTFIS (layout PROCEDA/EDI) é o arquivo que a empresa manda para a transportadora com as notas fiscais que ela vai
levar: destinatário, valores, peso, volumes e chave de acesso de cada nota. As notas vêm de uma expedição
(`fatur_exped`) ou das notas da transportadora num período.

## Uso

Conferido só com leitura em 139 bases (servidor e cópias locais): a tabela `cad_notfis`, em que o desktop grava a
lista, **não existe em nenhuma** e não está no modelo da implantação (o desktop dá erro ao abrir a lista);
`parametros.NOTFIS_SEQUENCIAL` está em 0 e `CARACTERISTICA_CUBAGEM_ID` vazio em todas. A tela veio do chamado 39428
(2022) e nunca foi usada. Por isso a web segue o layout do ACBr/PROCEDA, e não os desvios do desktop (abaixo).

## Escopo

| Desktop | SAX Web |
|---|---|
| Lista dos arquivos gerados (Novo, Alterar, Excluir) | sim — histórico com filtros, baixar de novo, gerar de novo e excluir |
| Notas por expedição ou por transportadora e período | sim, com prévia das notas e avisos antes de gerar |
| Versões 3.1 e 5.0 | sim |
| Sequencial em `parametros.NOTFIS_SEQUENCIAL` | sim, só avança |
| Peso cubado pela característica de cubagem | sim |
| Grava o arquivo numa pasta do computador | o arquivo é baixado pelo navegador e guardado no histórico |

## Tabelas

- `principal.cad_notfis` — nova (`scripts_banco/script_cad_notfis.sql`; versão do desktop em
  `scripts_banco/versao_sax/script_cad_notfis.sql`): as colunas do desktop (SEQUENCIA, FILIAL, TRANSPORTADORA_ID,
  EXPEDICAO_ID, USUARIO_ID, DATA_INICIAL, DATA_FINAL, DATA_CADASTRO, LOCAL_ARQUIVO, NOME_ARQUIVO, VERSAO) e três da
  web: QTDE_NOTAS, VALOR_TOTAL e ARQUIVO (o conteúdo, para baixar de novo). Sem a tabela a web gera o arquivo do mesmo
  jeito, sem histórico, e avisa.
- `principal.parametros` — NOTFIS_SEQUENCIAL (atualizado) e CARACTERISTICA_CUBAGEM_ID (lido).
- Leituras: `empresas`, `cad_nf` + `transacoes` + `series`, `fatur_exped`, `cad_clie`, `cad_forn`, `mvto_produtos`,
  `carac_prod`.

## Layout

| Versão | Registros | Tamanho da linha |
|---|---|---|
| 3.1 | 000, 310, 311, (312, 313, 333) por nota, 318 | 240 |
| 5.0 | 000, 500, 501, (503, 505, 506) por nota, 519 | 320 |

Texto alinhado à esquerda com espaços, números com zeros à esquerda e decimais implícitos, latin1, CRLF. Nome do
arquivo: `NOT31`/`NOT50` + dia e mês da data inicial + `_` + sequencial com 3 dígitos (`NOT311412_007.txt`).

## Decisões e diferenças em relação ao desktop

1. **Embarcadora (311/501)** com os dados da empresa escolhida; o desktop punha os da transportadora.
2. **Remetente do cabeçalho e UF geradora** da empresa escolhida, não da filial em que o usuário entrou.
3. **ICMS retido, IPI, PIS e COFINS** com os decimais do layout; o desktop multiplicava por 100 mais uma vez.
4. **Datas sem uso** zeradas; o desktop gravava 30121899.
5. **Identificação do intercâmbio** como no layout (3.1 `NOTDDMMHHMMS`, 5.0 `NOT50DDMMSSS`); o desktop usava o nome do
   arquivo cortado.
6. **Inscrição estadual do substituto** em branco (o desktop punha a UF).
7. **Só notas de saída, não canceladas, da empresa escolhida**; o desktop não filtrava empresa, entrada nem cancelada.
   Na expedição, as notas de outras empresas são contadas e avisadas.
8. **Peso cubado** só dos itens da nota (`mvto_produtos` TIPO 'F') não cancelados.
9. **Destinatário** do cadastro de fornecedores quando a nota é para fornecedor (`CLI_FOR` 'F').
10. **Sequencial** só avança (`GREATEST`); gerar de novo um arquivo do histórico mantém o sequencial dele.
11. **Arquivo** baixado pelo navegador e guardado em `cad_notfis.ARQUIVO`, com a quantidade de notas e o valor total.
12. **Sem a tabela** `cad_notfis` o arquivo é gerado sem histórico.
13. **Limites**: sequencial de 1 a 999 (três dígitos no nome), até 3000 notas e período de até 366 dias.
14. Mantido como no desktop: um 312/503 por nota, acentos mantidos (latin1), log no `Cad.Log` (1 inclusão, 2 alteração,
    3 exclusão) além da auditoria.

## API

- `GET /notfis/opcoes` — empresas liberadas, versões, padrões (mês atual, versão 3.1, próximo sequencial) e se há
  histórico.
- `GET /notfis/expedicoes?empresa=&texto=` — últimas 30 expedições com notas da empresa.
- `GET /notfis` — histórico (`texto`, `empresa`, `transportadora`, `data_inicial`, `data_final`, `limit`, `offset`).
- `POST /notfis/previa` — `{ empresa, expedicao | transportadora, data_inicial, data_final, versao, sequencia }`:
  notas, avisos, resumo e o nome do arquivo.
- `POST /notfis/gerar` — idem (com `id` para gerar de novo); 201/200 com o arquivo em base64; 422 com os problemas ou
  sem notas.
- `GET /notfis/:id/arquivo` — o arquivo guardado. `DELETE /notfis/:id` — exclui do histórico.
- Todas pedem a 694.01.

Código: `services/compras/notfis/{layout,regras,consulta,gravacao}.js`, `controllers/compras/notfis.js`,
`routes/compras/notfis.js`. Testes: `test/compras/notfis.test.js`.

### Exemplo de prévia (dados fictícios, resumido)

```json
{
  "nome_arquivo": "NOT311412_007.txt", "versao": "31", "sequencia": 7,
  "empresa": { "codigo": 1, "nome": "MATRIZ", "cnpj": "99888777000100" },
  "transportadora": { "codigo": 23, "razao": "TRANSPORTES TESTE LTDA", "cnpj": "11222333000181" },
  "expedicao": null, "periodo": { "data_inicial": "2026-12-01", "data_final": "2026-12-14" },
  "notas": [{ "codigo": 900, "numero": 1501, "serie": "1", "emissao": "2026-12-10", "destinatario": "501 - CLIENTE TESTE",
              "cidade": "Curitiba / PR", "volumes": 2, "peso_bruto": 12.5, "peso_cubado": 0, "total_nf": 1500, "avisos": [] }],
  "fora_da_empresa": 0, "cubagem_configurada": false, "sequencial_usado": [],
  "resumo": { "notas": 1, "total_nf": 1500, "total_produtos": 1450, "peso_bruto": 12.5, "volumes": 2, "com_aviso": 0 }
}
```
