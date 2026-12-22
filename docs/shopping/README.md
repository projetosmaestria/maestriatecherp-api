# Shopping no SAX Web

Migração do módulo Shopping do desktop (`Forms And Units/SHOPPING`; as regras de cálculo estão em `FuncoesShopping.pas`).

## Etapas

1. Módulo no menu e na tela inicial, boxes com a permissão 704 ou 445.
2. Banco (`scripts_banco/script_shopping.sql`), parâmetros do sistema, boxes com as duas locações e dados do demo.
3. Locações e histórico de boxes.
4. Extras.
5. Ordem de faturamento (condomínio e publicidade).
6. Chamada de capital.

## Como funciona

- O box é o cadastro de imóveis (`boxes`). O módulo é liberado em `empresas_liberacao.shopping`.
- Um box pode ter **uma locação ativa por empresa**: nos clientes, uma empresa cobra o condomínio e a outra a publicidade. `shp_locacoes.ID_FILIAL` diz qual é.
- A locação ativa impede inativar o box, mesmo que seja de uma empresa não liberada ao usuário (nesse caso a mensagem não mostra o locatário).

## Decisões de 22/12/2026

- **Vínculos repetidos** de box e título (`shp_box_ct_receb`): não apagar. A API conta cada título uma vez (`DISTINCT`). Limpeza, só em script separado para a base que os tem.
- **Registros excluídos**: exceção à regra de gravar `NULL`. O código fica gravado e a tela mostra "box excluído".
- **Extra**: o usuário escolhe condomínio ou publicidade; o nome do serviço só sugere.
- Erros do desktop que o SAX Web não repete: extra de crédito (`DEB_CRE = 'C'`) precisa abater; o definitivo é tudo ou nada; locação que não agrupa boleto com vários boxes; estorno com nota transmitida ou boleto registrado é barrado; a locação é excluída por `ID_LOCACAO`.
- O definitivo das etapas 5 e 6 só é liberado depois de comparado com o do desktop. A comparação do faturamento precisa antes dos índices na base usada.

## Parâmetros do sistema (`principal.parametros`, assunto "Shopping")

| Coluna | Uso |
|---|---|
| `SERV_CONDOMINIO`, `SERV_PUBLICIDADE` | serviço das notas de cada tipo de ordem; sem ele a ordem não é gravada (não aceitam nulo: em branco é 0) |
| `SERV_CHAMADACAPITAL` | serviço da chamada de capital; sem ele a ordem não é gravada |
| `CLIENTE_DIFER_CHAMADACAPITAL` | cliente que recebe a diferença entre o valor da ordem e a soma calculada. O desktop soma a diferença à cobrança desse cliente **na própria ordem**: se ele não estiver nela, a diferença se perde |
