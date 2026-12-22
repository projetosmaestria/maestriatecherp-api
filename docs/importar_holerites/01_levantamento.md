# Importar holerites

Tela do desktop: `FINANCEIRO/PlanilhaVencDesc.pas` (`TfrmPlanilhaVencDesc`, "Importação Planilha Holerite"). No SAX Web:
Financeiro > Importar holerites (`financial/payslips_import`), API `/holerite/importacao`, serviço
`services/financeiro/holerite/importacao`.

## O que o desktop faz

Lê o arquivo da folha conforme a descrição do sistema (`sistema_folha`: DOMINIO, PHOLHA, QUESTOR) e grava `holerites` e
`itens_holerite`, ligando cada código da folha ao vencimento/desconto por `itens_planilhaholerit`.

| Formato | Arquivo | Funcionário | Valores |
|---|---|---|---|
| Domínio | Excel, um bloco por "Empregado:", um mês por coluna e "13 Integral" | registro, CTPS e série | reais |
| Pholha | Excel, uma linha por funcionário e evento | CPF | centavos |
| Questor | texto `.FUN` separado por vírgula, uma linha por funcionário, só os totais | CPF | centavos |

Defeitos que não foram copiados:

- apagava os holerites da competência cadastrados no dia antes de importar, inclusive os digitados, e gravava sem transação;
- usava sempre o ano atual;
- sem o CPF, procurava o funcionário por parte do nome e gravava o CPF do arquivo no cadastro;
- código repetido ficava só com o último valor;
- procurava o código sem olhar o sistema de folha;
- o Domínio ficava sem totais e sem a observação que identifica a importação;
- não conferia permissão.

## Decisões (22/12/2026)

1. Nome "Importar holerites", no Financeiro, junto de Holerites, com botão na tela Holerites.
2. Permissão 138.02 (Novo). Substituir pede também a 138.04 (Excluir). Nenhuma permissão nova.
3. Os três formatos do desktop, escolhidos pelo sistema de folha.
4. Competência com mês e ano. No Pholha e no Questor vale a do arquivo, com aviso se for diferente da escolhida. Arquivo com mais
   de uma competência é recusado.
5. O 13º entra em 12/ano, identificado na observação, sem substituir o holerite normal de dezembro.
6. Funcionário por CPF exato; no Domínio, por registro, CTPS e série. Nome parecido é só sugestão, confirmada na prévia. O CPF do
   cadastro nunca muda.
7. Prévia obrigatória, com exportação. Dá para desmarcar funcionários.
8. Código sem ligação bloqueia a importação, e a prévia lista todos.
9. Holerite que já existe: pular (padrão) ou substituir. Só o importado antes é substituído; o digitado e o que gerou pagamento
   nunca são apagados.
10. Códigos repetidos são somados e os totais, calculados. No Questor o líquido é conferido com o do arquivo. Líquido negativo fica
    de fora.
11. Tudo ou nada, com log. O estorno da importação vale para todas, inclusive a do Questor feita no desktop.
12. Entrega completa (testes, celular, novidade, wiki).

## Detalhes de implementação

- As colunas são achadas a partir de um rótulo fixo do arquivo ("Empregado:", `NOME_COLABORADOR`), e não da posição absoluta.
- Pholha e Questor: divide por 100. Se algum valor tiver casas decimais, o arquivo é lido em reais e a prévia avisa.
- Questor: os totais entram no vencimento e no desconto ligados ao sistema em Referências; sem ligação, no primeiro de cada tipo sem
  referência no cadastro, como no desktop. A prévia mostra quais são.
- Só bloqueia o código usado por quem vai entrar. Tipo diferente (desconto na folha ligado a um vencimento) conta como código a corrigir.
- Holerite do Domínio importado no desktop não tem marca nenhuma: conta como digitado à mão e não é substituído nem estornado.
- O arquivo não fica guardado. A gravação recebe o arquivo de novo, refaz a análise dentro da transação e compara com a `conferencia`
  da prévia; se algo mudou, 409.

## Pendência

Os leitores seguem o que o desktop lê, com arquivos fictícios (`demo/dados/importar_holerites_arquivos.js`). Falta conferir com um
arquivo real de cada sistema. Arquivo real tem salário de funcionário: use só para conferência local, fora do repositório.
