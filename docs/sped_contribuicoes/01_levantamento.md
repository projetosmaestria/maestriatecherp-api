# SPED PIS/COFINS (EFD-Contribuições) no SAX Web: levantamento (etapa 5)

- Data: 23/12/2026. Situação: **15 decisões aprovadas em 23/12/2026**; entrega 1 pronta no ramo (`02_motor.md`), com um ponto novo a decidir na entrega 2: onde guardar a conta contábil.
- Desktop: `CONTABIL/SpedPisCofins.pas` (3.979 linhas), `USped.pas` e `forms_consulta/u_consultaSpedPisConfins.pas` (ramo
  develop, 23/12/2026). Permissão 383. Base de testes consultada só para leitura.

## 1. Legislação e prazos

| Assunto | O que vale | Fonte |
|---|---|---|
| Fim da apuração | A NT 13/2026 diz 31/12/2026. Decisão do STF de 21/12/2026 (ADIs 8053 e 8071), já em vigor e sujeita a referendo do Plenário, passou a CBS para 01/03/2027 e manteve PIS e COFINS até 28/02/2027. A Receita ainda não ajustou a nota técnica [não localizado] | NT 13 lida no original; decisão por imprensa e escritórios |
| Prazo | 10º dia útil do 2º mês seguinte: novembro em janeiro, dezembro em fevereiro, janeiro em março, fevereiro em abril de 2027 | secundária (IN RFB 1.252/2012) |
| Saldo de crédito | Usado contra a CBS por pedido próprio, que depende da EFD-Contribuições de dezembro/2026 transmitida (IN RFB 2.355/2026) | secundária |
| 1100 e 1500 | O validador compara o saldo com as escriturações anteriores. Divergência é aviso no programa e **erro na transmissão** | NT 13, anexo II |
| 1950, 1959 e 1980 | Preenchidos pelo próprio validador; não gerar | NT 13 |
| F150 | Crédito presumido de 9,25% sobre o estoque de abertura: empresa do regime cumulativo e bens com ST ou monofásicos. Uma única escrituração, de janeiro a junho de 2027; exige o inventário de 31/12/2026 | NT 13, anexo III |
| Depois do fim | Só regime de caixa, F120, F130 e F150. Retificações dos cinco anos anteriores continuam | NT 13 e secundárias |
| CBS, IBS e IS nas notas de 2026 | Não entram nos registros; o leiaute não muda em 2026 | secundária (NT 11) |

Não confirmados: leiaute 006 [suposição, em vigor desde 2020], versão atual do validador, tratamento do CNPJ alfanumérico, efeito
da decisão do STF sobre a data do estoque de abertura.

## 2. O que o desktop faz

Uma escrituração por empresa, ano e mês (`sped_contribuicoes`, chave única). Lê o espelho fiscal, grava as tabelas `spdf*`
com `TIPO_ARQUIVO = 'C'` e monta os blocos 0, A, C, D, F, M, 1 e 9 pelo ACBr. Opções: original ou retificadora, atividade,
método de apropriação, tipo de contribuição, matriz e filiais, entradas/saídas, dados do contador, conta do plano
financeiro por empresa. Consulta: novo, alterar, excluir (383.02) e submenu Imprimir (relatórios do FastReport).
Regime pelo campo `empresas.LUCRO` (P presumido, R real). Regras em `ZCAD_PARA*`/`ZCAD_EMPR*`: nenhuma lida neste form.

### Defeitos e lacunas

1. **Crédito nunca é apurado**: o bloco M filtra CST 01 a 09 e depois procura o 50; M100 e M105 não saem. O M500 e o M505
   seriam gravados com zero. Sem 1100 e 1500, não há controle de saldo.
2. **Filiais de fora**: a leitura das notas filtra pelo CNPJ da matriz, mesmo com "Gerar matriz e filial = Sim".
3. **Bloco M por estabelecimento**: limpa os registros a cada empresa; ficaria só a última. A apuração é uma por CNPJ raiz.
4. Sem conta do plano financeiro na empresa, nenhuma nota é lida (`inner join`), sem aviso.
5. Nota de serviço tomado com CFOP 1.933/2.933 fora do modelo 55 é descartada, com o crédito.
6. Energia, água e gás são lidos mas não escriturados (C500 a C505 não existem).
7. Frete: D100 sem D101 e D105; comunicação: D500 sem D501 e D505. Sem eles não há crédito.
8. A170 com alíquota e valor do PIS sempre zero; serviço tomado sai como emissão própria; retenções zeradas no A100.
9. Receita isenta, alíquota zero e sem incidência não sai (M400, M410, M800 e M810 comentados).
10. M210/M610 numa linha só, com a alíquota do primeiro grupo, mesmo com CSTs e alíquotas diferentes; código da
    contribuição 02 (alíquota diferenciada) para a alíquota básica do lucro real.
11. O método de apropriação só é habilitado no lucro presumido, quando se aplica ao real; o 0111 sai zerado.
12. Só transações de compra, venda e conhecimento: devoluções e outras operações ficam fora.
13. C175 usa o CST do PIS também na COFINS e ignora itens sem imposto.
14. Valor do item = quantidade × preço arredondado em duas casas; pode divergir da nota.
15. Retificadora sem o número do recibo anterior. Uma linha por mês: gerar de novo apaga o que havia.
16. Bloco F só com o F010: sem outras receitas (F100), imobilizado (F120, F130) e retenções (F600).

## 3. O que já existe no SAX Web

- Espelho fiscal com base, alíquota, CST e valor de PIS e COFINS por item de produto e serviço, com correção e recálculo.
- Do SPED Fiscal: leitura do espelho, escritor de registros, geração em segundo plano com aviso, histórico, situação
  transmitida, validação prévia, exportação e a tela. Os blocos não servem: os registros têm o mesmo nome e outros campos.
- Apuração do PIS e da COFINS (1051): só produtos, uma direção por vez, sem saldo. Não substitui o bloco M.
- Inventário (bloco H) e CIAP, fontes do F150 e do F130.

## 4. Banco

- `sped_contribuicoes` (4 registros na base de testes): só do desktop; fica como está.
- `sped_leiaute` tem chave por registro, campo e versão: o C100 daqui colidiria com o do SPED Fiscal. Tabela própria.
- `transacoes.NATUREZA_BASE_CREDITO_SPED` e a dos serviços só aceitam 03, 05, 06, 07, 13, 14 e 15. Faltam as de revenda
  (01), insumo (02), energia (04), devolução (12) e outras. Item de produto não tem o campo.
- Não há campo para a natureza da receita sem tributação (M410 e M810) nem para PIS e COFINS retidos recebidos.
- Medição (julho a setembro de 2026): CST preenchido em todos os itens; 1 item com CST do PIS inválido ("5"); 7 itens de
  industrialização com base e alíquota e valor zero; conhecimentos de transporte sem CST, base e valor; CST 50 em compras
  de uso e consumo e em devoluções de compra. São casos para a validação prévia, não para o gerador corrigir sozinho.

Tabelas novas propostas (principal), sem chave estrangeira em campo que o desktop grave com `0`:

| Tabela | Conteúdo |
|---|---|
| `sped_contrib_leiaute` e `_versao` | Campos por registro e vigência |
| `sped_contrib_geracao` | Arquivos gerados: CNPJ raiz, período, original ou retificadora, recibo, opções, situação |
| `sped_contrib_credito` | Saldo por mês de origem, tributo e tipo de crédito: apurado, usado e disponível |
| `sped_contrib_lancamento` | Informados: outras receitas, retenções, imobilizado, ajustes e receitas sem tributação |

## 5. Decisões aprovadas

| Nº | Decisão | Recomendação |
|---|---|---|
| 1 | Vale migrar, com o fim próximo? | Sim, enxuto: dezembro/2026 define o saldo que vai para a CBS, e há retificações por cinco anos |
| 2 | Regimes | Lucro real e presumido por competência, com notas detalhadas. Fora: regime de caixa, instituição financeira, cooperativa, SCP, folha e bloco P |
| 3 | Empresas do arquivo | Um arquivo por CNPJ raiz com todos os estabelecimentos; exige todas liberadas ao usuário |
| 4 | Documentos | A100/A170, C100/C170, C175 (NFC-e), C500, D100 com D101/D105 e D500 com D501/D505 |
| 5 | O que entra | Pelo CST do item, não pelo tipo da transação. Remessa e retorno (receita nem crédito) ficam fora e contam no resumo |
| 6 | Natureza do crédito | A da transação ou do serviço quando for específica; senão pelo CFOP; o usuário pode trocar na conferência |
| 7 | Frete sem PIS e COFINS no espelho | Avisar e só creditar o que for marcado na conferência; nunca creditar sozinho |
| 8 | Lucro real com receita não tributada ou exportação | Rateio proporcional pela receita bruta como padrão; apropriação direta só pelo CST informado |
| 9 | Receita sem tributação | Natureza informada por CST e NCM numa lista guardada para os meses seguintes |
| 10 | Bloco F | Digitado: outras receitas, retenções e imobilizado (o CIAP só sugere os bens) |
| 11 | Saldo de créditos | Controle no SAX Web, com saldo inicial digitado por mês de origem e uso do mais antigo primeiro |
| 12 | Estoque de abertura (F150) | Entrega própria, a partir do inventário de 31/12/2026, depois da nova versão do validador |
| 13 | Tela e permissão | Contábil > SPED > Gerar SPED PIS/COFINS, com 383.01 e 383.03, as mesmas do SPED Fiscal |
| 14 | Data do fim | Em tabela, por vigência: 28/02/2027 enquanto valer a decisão do STF |
| 15 | Desktop | Sem correção; avisar que o arquivo dele não apura crédito |

## 6. Entregas propostas

1. Leiaute, leitura, blocos 0, A, C e D, validação prévia.
2. Blocos M, F e 1 (1100, 1500), saldo de créditos e lançamentos informados.
3. Tela, testes, ambiente demo, post da wiki e novidade. Alvo: antes do prazo de dezembro/2026, em fevereiro de 2027.
4. F150 e o que restar depois do fim da apuração, até junho de 2027.

## 7. Perguntas

- **Contador**: natureza dos créditos de uso e consumo; crédito do frete; receitas financeiras; critério de rateio; alíquota
  zero depois da LC 224/2025; ICMS fora da base nas notas antigas.
- **Equipe**: quais clientes entregam pelo SAX e quais pelo sistema do contador; TXT transmitidos para comparação.
