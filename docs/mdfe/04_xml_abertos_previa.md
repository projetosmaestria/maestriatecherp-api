# Recuperar o XML, MDF-e em aberto e prévia lateral

Etapa 3, de 23/12/2026. Base: SAX desktop, `VENDAS/FuncoesVendas.pas` (`RecuperarXMLMDFe`). O aviso de MDF-e em aberto e a prévia não existem no desktop. Código: `services/fiscal/sysnf/mdfe_recuperar.js` e `mdfe_abertos.js`. Nenhuma mudança de banco e nenhuma permissão nova.

## Recuperar o XML

O desktop monta o MDF-e de novo pelo cadastro, assina outra vez e grava, sem comparar com o autorizado e apagando o XML do cancelamento. No SAX Web só entra o que a SEFAZ autorizou:

1. O guardado no SAX, se tiver o protocolo e o mesmo digest: nada muda.
2. Sem arquivo enviado, o do SysNF.
3. O arquivo do usuário (até 2 MB): a chave é a do MDF-e, a assinatura está íntegra e o digest é o da SEFAZ.
4. MDF-e assinado sem o protocolo: ele vem da consulta na SEFAZ e só é juntado com o mesmo digest.

- **Digest de comparação**: o da consulta na SEFAZ. Quando ela não o devolve (fora do ar ou MDF-e antigo), vale `digest_value_mdfe`, gravado na autorização. Sem nenhum dos dois, o arquivo não é aceito (503).
- Só autorizado, encerrado e cancelado. O XML do cancelamento nunca é mexido. Permissão 033.20, com registro no histórico.

## MDF-e em aberto no SAX (aviso)

`GET /mdfe/abertos` e o campo `abertos` da prévia de emissão. Só avisa: o MDF-e pode ter sido encerrado fora do SAX.

| Rejeição | MDF-e ainda aberto |
|---|---|
| 611 | Mesma placa, tipo de emitente e UF de descarregamento |
| 662 | Mesma placa e tipo de emitente, no sentido oposto da viagem |
| 462 | Mesma placa, há mais de 5 dias, com até 2 UF de percurso |
| 686 | Qualquer placa, há mais de 30 dias |

- Vale para as filiais com o mesmo CNPJ base e no mesmo ambiente (`ambiente_mdfe` 0 vale como o da empresa). O tempo conta da transmissão.
- De filial não liberada ao usuário só aparece a quantidade.
- As regras vieram de páginas de ajuda de outros sistemas, que citam o MOC 3.00b: conferir no manual oficial.

## MDF-e em aberto na SEFAZ

`GET /mdfe/abertos_sefaz` usa o serviço de não encerrados da SEFAZ (NT 2015/001: 111 localizou, 112 não localizou), só para o CNPJ da empresa escolhida. Não altera nada. O encerrado só no SAX é acertado por "Consultar na SEFAZ"; o que não está no SAX, por "Encerrar por XML". Exige o SysNF com a rota `/api/v1/mdfe/nao-encerrados`: no anterior, a API responde 503 `sysnf_desatualizado`.

## A confirmar

- **Homologação real**: só o SysNF simulado foi usado. O endereço e a ação SOAP do serviço de não encerrados não foram conferidos com o WSDL.
