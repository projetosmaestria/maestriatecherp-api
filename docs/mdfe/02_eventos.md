# Encerrar, encerrar por XML e cancelar MDF-e pelo SysNF

Etapa 2, parte A, de 22/12/2026. Base: SAX desktop, `VENDAS/NFe.pas` (`ConfirmaMDFe`, `ConfirmaMDFeXML`, `CancelarMDFe_ACBR`) e `_Shared/uConsMDFe.pas`. Código: `services/fiscal/sysnf/mdfe_eventos.js` (regras e envio), `mdfe_xml.js` (leitura do arquivo) e `controllers/vendas/mdfe.js` (permissões e histórico).

## Decisões

1. **Protocolo**: `protocolo_mdfe` é sempre o da autorização. O do evento fica no histórico e no XML do evento. Nos MDF-e antigos, em que o desktop gravou o do evento por cima, é enviado o `nProt` do `protMDFe` guardado em `xml_mdfe.XML_NFE`; a coluna não é corrigida.
2. **Só o autorizado** pode ser encerrado ou cancelado. `CANCELADA = 'S'` vale como cancelado, mesmo com situação A. O encerrado não aceita cancelamento.
3. **Cancelar**: justificativa de 15 a 255 caracteres, contada depois de juntar os espaços repetidos. Grava situação C, `CANCELADA = 'S'` e o XML do evento em `xml_mdfe.XML_PED_CANC`.
4. **Encerrar**: o usuário confirma a data e a cidade. As sugestões são hoje e o descarregamento do cadastro. A data vai da emissão até hoje (horário de Brasília). Grava situação E, `DATA_ENCERRAMENTO` (a do evento) e `HORA_ENCERRAMENTO` (a do registro na SEFAZ).
5. **Encerrar por XML**: só de empresa liberada ao usuário, pelo CNPJ da chave. Empresa sem cadastro, não liberada, e MDF-e gravado em empresa não liberada dão a mesma resposta (404 `empresa_nao_liberada`). O MDF-e que está no SAX segue as mesmas regras e é gravado; o que não está só tem o evento enviado, com o registro no log pela chave.
6. **Permissões**: 033.20 para encerrar e encerrar por XML; 033.03 para cancelar.
7. **Banco**: nenhuma mudança de estrutura. O XML do encerramento fica no SysNF, porque `xml_mdfe` não tem coluna para ele.

## Arquivo do encerramento por XML

Até 2 MB, sem DOCTYPE nem ENTITY, `mdfeProc` no namespace do MDF-e, modelo 58, chave com dígito válido, protocolo da mesma chave, `cStat` 100 e ambiente informado. Chave, protocolo e ambiente saem do arquivo ou do banco, nunca do que a tela mandou. A assinatura não é conferida: quem decide é a SEFAZ, pela chave e pelo protocolo.

## Retorno do SysNF

| Retorno | O que acontece | Resposta da API |
|---|---|---|
| 200 com a situação do evento | Grava, com a linha travada e a situação conferida de novo | 200 |
| 200 `recuperado` | Grava a data e a cidade do evento registrado, que podem não ser as pedidas | 200, com `recuperado` |
| 409 `ja_encerrado` ou `ja_cancelado` | A situação é acertada pela rotina de "Consultar na SEFAZ" | 200 com `recuperado` se é o evento pedido; 409 se é o outro |
| 400 `evento_recusado` com `cStat` | Nada muda | 422 com o motivo |
| 400 `evento_recusado` sem `cStat` | Nada foi enviado: a conexão não abriu | 503 `sefaz_sem_conexao` |
| 202, falha de rede, 5xx, 200 sem a situação do evento | Nada muda | 504 `evento_pendente`: repetir é seguro |
| 500 `assinatura_invalida`; 503 `banco_indisponivel` e `leiaute_indisponivel` | Nada foi enviado | 502; 503 |
| Aceito, com falha ao gravar | O SAX continua como estava | 500 `nao_gravado`: use "Consultar na SEFAZ" |

## Diferenças em relação ao desktop

| Desktop | SAX Web |
|---|---|
| Marcava E com qualquer retorno do encerramento | Só com o aceite da SEFAZ |
| Gravava o protocolo do evento por cima do da autorização | Preserva o da autorização |
| Usava o ambiente do parâmetro da empresa | O ambiente do MDF-e |
| Mandava `cUF` como sigla | O SysNF tira o código da UF do município |
| Encerrava sempre com a data de hoje e a cidade do cadastro | O usuário confirma as duas |
| Por XML, gravava só a data e deixava a situação em A | Grava E |
| O cancelamento gravava só `CANCELADA` | Grava também a situação C e o XML do evento |
| Não conferia permissão nem empresa liberada | 033.20 e 033.03, e a empresa do usuário |

## Documentos do MDF-e cancelado (como é hoje)

O cadastro não confere se a NF-e ou o CT-e já está em outro MDF-e: só recusa documento repetido no mesmo MDF-e, cancelado, sem chave ou de outra matriz. Por isso o documento já pode entrar em outro MDF-e antes ou depois do cancelamento, e cancelar não apaga nada de `cad_mdfe_xml`. Efeito colateral: a nota continua "usada em MDF-e" e não pode ser excluída em Faturamentos, mesmo com o MDF-e cancelado (`services/financeiro/faturamento_exclusao.js`, `VINCULOS_NOTA`). A regra não foi mudada.

## A confirmar

- **Prazos** de cancelamento e de encerramento: sem fonte oficial conferida. Nenhuma mensagem cita prazo; quem recusa é a SEFAZ.
- **MDF-e que o desktop marcou E sem o aceite da SEFAZ**: resolvido na parte B: a consulta que devolve 100 sem o evento de encerramento o reabre (`03_pagamento_frete.md`).
- **Homologação real**: só o SysNF simulado por mock foi usado nesta parte.
