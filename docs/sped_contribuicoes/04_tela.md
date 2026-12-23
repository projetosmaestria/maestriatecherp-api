# SPED PIS/COFINS: geração e tela (etapa 5, entrega 3)

Contábil e Escrita > SPED > Gerar SPED PIS/COFINS. Permissões 383.01 (tudo) e 383.03 (marcar como transmitido).

## Peças

| Arquivo | O que faz |
|---|---|
| `services/sped_contribuicoes/geracao.js` | histórico (`sped_contrib_geracao`): abrir, concluir, falhar e marcar como transmitido |
| `services/sped_contribuicoes/execucao.js` | opções da tela, validação prévia, montagem em segundo plano e arquivo |
| `services/sped_contribuicoes/consulta.js` | leitura para a tela: opções, listagens, prévia e cadastros |
| `services/sped_contribuicoes/cadastro.js` | gravação de contas, naturezas, lançamentos e saldo (entrega 2) |
| `controllers/contabil/sped_contribuicoes*.js` | HTTP, filtros avançados e colunas das duas grids |
| `scripts_banco/script_sped_contrib_geracao.sql` | tabela do histórico |

## Regras

- **Um arquivo por raiz do CNPJ.** Só vê e gera quem tem todas as empresas do CNPJ liberadas; para os demais a resposta é 404.
- **Uma geração de cada vez** por pessoa jurídica, qualquer que seja o mês: cada arquivo parte do saldo de créditos do anterior.
  Geração parada há mais de 2 horas vira erro.
- **Mês transmitido** só aceita retificadora, que pede o recibo do arquivo anterior (41 letras e números, com ou sem a
  pontuação). A retificadora não exige uma original no SAX Web: ela pode ter saído de outro programa.
- **Arquivo pronto fecha o saldo de créditos do mês**, na mesma transação. Se um mês seguinte já estava fechado, a geração
  guarda em `regerar` o primeiro deles, e o sino avisa.
- **Bloqueio** encerra a geração com erro e a lista; nada muda no saldo. O mês do saldo inicial, ou antes dele, também bloqueia.
- O arquivo fica na base do SPED Fiscal (`SPED_ARQUIVOS_PASTA`), em `<prefixo>/pis_cofins/<raiz>/`, em ISO-8859-1.

## Conferência antes de gerar

`POST /validar` devolve duas listas em que o usuário decide:

- `creditos`: itens de serviço, energia, transporte e comunicação com crédito, com a natureza que vai no arquivo. A troca volta em
  `opcoes.naturezas` (`{ "nota|item": "03" }`). Nos produtos a natureza segue o CFOP, como no validador, e não troca.
- `fretes`: conhecimentos sem PIS/COFINS na nota. Só entram os marcados em `opcoes.fretes` (`{ "nota": { indNatFrt, cst } }`), com
  as alíquotas básicas sobre o total sem o ICMS.

As escolhas ficam nas opções da geração e voltam na próxima do mesmo mês. Regime, apropriação, atividade, contador e dispensa da
ECD são sugeridos a partir do último arquivo.
