# Levantamento do cálculo de impostos (endpoint `POST /fiscal/impostos`)

Feito em 10/11/2026 a partir do fonte do SAX desktop (newsax, ramo develop) e da base de testes engepad (só SHOW/SELECT).

| Arquivo | Conteúdo |
|---|---|
| 00_decisoes.md | Decisões do usuário (escopo, referência, transação, 14 questões fiscais, DIFAL) e o que está em reconfirmação |
| 01_regras.md | Regras tributárias (`uFuncoesRegrasImpostos.pas`, `uRegraIBSCBS.pas`): SQL, prioridades, casos especiais, conferência no banco |
| 02_produtos_tela.md | O que segue a conta da tela da nota (NF.pas): DIFAL, desoneração, monofásico, importação, rateios, totais, arredondamento |
| 03_tributos_nfe.md | A rotina que gera o valor da NF-e (`UTributos.pas` `NewRecalcular_Tributos`) e como o XML (`NFe.pas`) a usa |
| 04_servicos_ibscbs.md | Serviços, ISS, retenções, IBS/CBS (`uCalculadoraIBSCBS.pas`) e o total da nota |
| 05_cabecalho_gravacao_testes.md | Cabeçalho fiscal, transação, presença e frete (códigos da NF-e), permuta, gravação, roteiro do teste com notas emitidas e os consumidores atuais |
| 06_devolucao_importacao_permuta.md | Etapa 4: devolução/retorno com a nota de origem (cópia das regras, saldo, regime diferente), devolução sem origem, importação completa (TEC, aduaneiras, IOF, Siscomex, AFRMM), permuta; conferência na engepad e pontos para decisão |

Cada arquivo termina com "Defeitos e o que fazer no Node". Onde uma decisão muda o desktop, o texto traz "No Node:".
