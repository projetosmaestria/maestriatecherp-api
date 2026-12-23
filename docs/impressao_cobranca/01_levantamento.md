# Configuração de impressão de cobrança (Tipos de recebimento)

Item do menu de contexto de Tipos de pagamento/recebimento do SAX desktop (permissão 101.06 - Configurar documento), migrado em 23/12/2026.

## No desktop

- Janela: `_Shared/ConfigBoleto.pas/.dfm`. Boleto: `_Shared/u_dm_boleto.pas` (`getTextoLivrePersonalizado`). Troca das variáveis: `_Shared/DADOS.pas` (`substituiTextoImpressaoBoleto`, `GerarImpresBoleto`, `EncSubst`) e `_Shared/Funcoes.pas` (`FindReplace`).
- Campos de `tip_rece`: `TIPO_IMPR` (A = boleto pelo ACBr, B e F = boleto antigo com dados do recebimento ou do faturamento, P = matricial), `TIPO_IMPRESSAO_ACBR`, `CONFIGURACAO` (texto), `ORDEM_PROD`, `LOCAL_IMPRESSAO`, `SEXTO_OITAVO`, `CONDENSADO` e `NEGRITO`. Não houve script de banco.
- O texto sai no recibo do pagador do boleto. Na matricial, ele é o documento inteiro.
- "Sem configuração!!!" é o texto que o desktop grava quando nada foi configurado.

## Decisões aprovadas em 23/12/2026

1. Acesso pelo "Mais ações" da listagem e da visualização, com a 101.06.
2. Gravação nos mesmos campos do desktop: vale nos dois.
3. Editor com lista de variáveis, busca, clique para inserir e prévia com dados de exemplo.
4. O boleto do SAX Web imprime o texto na área livre do recibo do pagador. Sem texto, continua como era.
5. O boleto do SAX Web usa quebra de linha e negrito e ignora o resto do HTML. O que não cabe é cortado, e a prévia avisa.
6. Do faturamento, o SAX Web atende nota, totais, produtos, serviços e parcelas. A janela lista as variáveis do texto que só saem no desktop.
7. A matricial é configurada no SAX Web e impressa só pelo desktop.
8. Mudar para matricial pede confirmação: o desktop deixa de imprimir o boleto do tipo.
9. Tipo novo de cobrança criado no SAX Web nasce como boleto (`TIPO_IMPR = 'A'`). Os já gravados não mudam; a janela avisa.
10. Só empresas liberadas ao usuário, com histórico campo a campo.

## Como funciona na API

`services/financeiro/cobranca/texto_boleto/`: `catalogo.js` (variáveis; `web: false` = só o desktop preenche), `motor.js` (troca e quebra em linhas), `valores.js` (formatos), `dados.js` (leitura em lote), `exemplo.js` (prévia). `cobranca/dados.js` `apoio()` monta o texto de cada título, então toda emissão de boleto (PDF, e-mail, XKEYchat, impressão do faturamento) o recebe. Uma falha no texto não impede a emissão.

Área do recibo: 15 linhas de 126 caracteres (Courier 7).

## Diferenças em relação ao desktop

- As variáveis são trocadas numa passada só: o valor de uma nunca é lido como outra.
- A largura de uma variável não apaga a variável, a formatação ou a linha seguinte.
- CNPJ, inscrição, telefone, fax e e-mail da empresa (M4 a M8 do recebimento) saem inteiros; o desktop os corta em 2 caracteres.
- Variáveis de posição fixa (`»P00` a `»Q79`, `»R00` a `»R74`, `»T00` a `»T49`) ficam em branco no SAX Web; use a repetição com `»SERV`, `»PARC` e `»PROD`.
- Os limites de linhas por série da nota (LIN_PROD, LIN_SERV, LIN_PARC) não se aplicam: vale o limite da área do recibo.
