# Sicoob — API Cobrança Bancária v3 (especificação oficial 3.0.10.1)

Lida no Portal Developers do Sicoob (developers.sicoob.com.br, área logada) em 30/11/2026. Base: https://api.sicoob.com.br/cobranca-bancaria/v3 — sandbox: https://sandbox.sicoob.com.br/sicoob/sandbox/cobranca-bancaria/v3.
Resumo gerado a partir do swagger (serviços, parâmetros e respostas resumidas; definições completas). Usado por api/services/financeiro/cobranca_bancaria/.

## Serviços
# TAGS
- Boleto: Inclusão e Manutenção de Boleto Bancário.
- Pagador: Inclusão e Manutenção de Pagador.
- Negativação: Negativação de Boleto Bancário Vencido e Não Pago.
- Protesto: Protesto de Boleto Bancário Vencido e Não Pago.
- Movimentação: Gestão da Carteira de Cobrança Bancária.
- Webhook: Webhook para notificações periódicas de eventos associados a diferentes tipos de movimento.
- Apoio: Serviços de apoio da API
# PATHS
## POST /boletos — Incluir boletos
desc: Serviço para a inclusão de boletos. É possível a inclusão de 1 boleto por requisição.
params: boleto(body*:Boleto) [Inclusão das informações detalhadas do boleto de cobrança.]
200: Solicitação recebida com sucesso. -> {"type":"object","properties":{"resultado":{"type":"object","required":["codigoModalidade","codigoEspecieDocumento","dataEmissao","nossoNumero","seuNumero","codigoBarras","linhaDigitavel","identificacaoEmissaoBoleto","valor","numeroParcela","aceite","codigoProtesto","codigoNegativacao","tipoDesconto","dataVencimento","valorAbatimento","tipoMulta","dataMulta","valorMulta","tipoJurosMora","dataJurosMora","valorJurosMora","numeroCliente","numeroContaCorrente"],"properties":{"numeroCliente":{"type":"integer","format":"int32","description":"Número que identifica o contrato do beneficiário.","example":25546454},"codigoModalidade":{"type":"integer","format":"int32","description":"Número que identifica a modalidade do boleto.\n - 1 SIMPLES COM REGISTRO","example":1},"numeroContaCorrente":{"type":"integer","format":"int32","description":"Número da Conta Corrente para crédito do boleto."},"codigoEspecieDocumento":{"type":"string","description":"Espécie do documento\n - CH - Cheque\n - DM - Duplicata Mercantil\n - DMI - Duplicata Mercantil Indicação\n - DS - Duplicata de Serviço\n - DSI - Duplicata Serviço Indicação\n - DR - Duplicata Rural\n - LC - Letra de Câmbio\n - NCC - Nota de Crédito Comercial\n - NCE - Nota de Crédito Exportação\n - NCI - Nota de Crédito Industrial\n - NCR - Nota de Crédito Rural\n - NP - Nota Promissória\n - NPR - Nota Promissória Rural\n - TM - Triplicata Mercantil\n - TS - Triplicata de Serviço\n - NS - Nota de Seguro\n - RC - Recibo\n - FAT - Fatura\n - ND - Nota de Débito\n - AP - Apólice de Seguro\n - ME - Mensalidade Escolar\n - PC - Pagamento de Consórcio\n - NF - Nota Fiscal\n - DD - Documento de Dívida\n - BDP - Boleto Proposta\n - OU - Outros","example":"DM"},"dataEmissao":{"type":"string","format":"date","description":"Data de emissão do boleto\nFormato: yyyy-MM-dd\n","example":"2025-09-01"},"nossoNumero":{"type":"integer","format":"int32","description":"Número que identifica o boleto."},"seuNumero":{"type":"string","description":"Informar o número que identifica o boleto no sistema do beneficiário.","example":"012345678901234567"},"identificacaoBoletoEmpresa":{"type":"string","description":"Destinado para uso da Empresa Cedente para identificação do Boleto","example":"01234567890123456789"},"codigoBarras":{"type":"string","description":"Número de código de barras do boleto com 44 posições.","example":"07092501614004706610157633070651479470000006500"},"linhaDigitavel":{"type":"string","description":"Número da linha digitável do boleto com 47 posições.","example":"42297115040000195441184217468127172300000023124"},"identificacaoEmissaoBoleto":{"type":"integer","description":"Identificação de Emissão do Boleto - 1 Banco Emite - 2 Cliente Emite","example":1},"identificacaoDistribuicaoBoleto":{"type":"integer","description":"Identificação de Distribuição do Boleto\n - 1 Banco Distribui\n - 2 Cliente Distribui","example":1},"valor":{"type":"number","format":"double","description":"Valor nominal do boleto.","example":156.23},"dataVencimento":{"type":"string","format":"date","description":"Data de vencimento do boleto.\nFormato: yyyy-MM-dd\n","example":"2025-09-25"},"dataLimitePagamento":{"type":"string","format":"date","description":"Data de limite para pagamento do boleto.\nFormato: yyyy-MM-dd\n","example":"2025-11-05"},"valorAbatimento":{"type":"number","format":"double","description":"Valor do abatimento.","example":5.57},"tipoDesconto":{"type":"integer","format":"int64","description":"Informar o tipo de desconto a ser aplicado no boleto.\n - 0 Sem Desconto\n - 1 Valor Fixo Até a Data Informada\n - 2 Percentual até a data informada\n - 3 Valor por antecipação dia corrido\n - 4 Valor por antecipação dia útil\n - 5 Percentual por antecipação dia corrido\n - 6 Percentual por antecipação dia útil","example":1},"dataPrimeiroDesconto":{"type":"string","format":"date","description":"Data do primeiro desconto.\nFormato: yyyy-MM-dd\n","example":"2025-09-15"},"valorPrimeiroDesconto":{"type":"number","format":"double","description":"Valor do primeiro desconto","example":22.5},"dataSegundoDesconto":{"type":"string","format":"date","description":"Data do segundo desconto\nFormato: yyyy-MM-dd\n","example":"2025-09-20"},"valorSegundoDesconto":{"type":"number","format":"double","description":"Valor do segundo desconto","example":15.5},"dataTerceiroDesconto":{"type":"string","format":"date","description":"Data do terceiro desconto\nFormato: yyyy-MM-dd\n","example":"2025-09-24"},"valorTerceiroDesconto":{"type":"number","format":"double","description":"Valor do terceiro desconto","example":10.5},"tipoMulta":{"type":"integer","description":"Tipo de Multa\n - 0 Isento\n - 1 Valor Fixo\n - 2 Percentual","example":1},"dataMulta":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.\nFormato: yyyy-MM-dd","example":"2025-11-05"},"valorMulta":{"type":"number","format":"double","description":"Valor da multa.","example":5.5},"tipoJurosMora":{"type":"integer","description":"Tipo de Juros de Mora\n - 1 Valor por dia\n - 2 Taxa Mensal\n - 3 Isento","example":1},"dataJurosMora":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.\nFormato: yyyy-MM-dd","example":"2025-11-05"},"valorJurosMora":{"type":"number","format":"double","description":"Valor do Juros de Mora.","example":4.5},"numeroParcela":{"type":"integer","format":"int64","description":"Número da parcela.","example":1},"aceite":{"type":"boolean","description":"Identificador do aceite do boleto.","example":true},"codigoNegativacao":{"type":"integer","description":"Código de Negativação do Boleto\n - 2 Negativar Dias Úteis\n - 3 Não Negativar","example":2},"numeroDiasNegativacao":{"type":"integer","description":"Número de Dias para Negativação do Boleto","example":60},"codigoProtesto":{"type":"integer","description":"Código de Protesto do Boleto\n - 1 Protestar Dias Corridos\n - 2 Protestar Dias Úteis\n - 3 Não Protestar","example":1},"numeroDiasProtesto":{"type":"integer","description":"Número de Dias para Protesto do Boleto","example":30},"quantidadeDiasFloat":{"type":"integer","description":"Quantidade de Dias de Float.","example":2},"pagador":{"type":"object","properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do pagador. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome completo do pagador. `Tamanho máximo 50`","example":"Nome completo do pagador X"},"endereco":{"type":"string","description":"Endereço do pagador.","example":"Endereço do pagador X"},"bairro":{"type":"string","description":"Bairro do pagador.","example":"Bairro do pagador X"},"cidade":{"type":"string","description":"Cidade do pagador.","example":"Cidade do pagador X"},"cep":{"type":"string","description":"CEP do pagador.","example":"00000000"},"uf":{"type":"string","description":"UF do pagador.","example":"OU"},"email":{"type":"string","description":"E-mail do Pagador.","example":"pagador@dominio.com br"}}},"beneficiarioFinal":{"type":"object","properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 40`","example":"Beneficiário Y"}}},"mensagensInstrucao":{"type":"array","items":{"type":"string","description":"A lista de mensagem permite 5 mensagens com máximo de 40 caracteres."},"example":["Descrição da Instrução 1","Descrição da Instrução 2","Descrição da Instrução 3","Descrição da Instrução 4","Descrição da Instrução 5"]},"rateioCreditos":{"type":"array","items":{"$ref":"RateioCredito"}},"pdfBoleto":{"type":"string","description":"String na Base64 do PDF do Boleto.","example":"JVBERi0xLjQKJeLjz9MKMyAwIG9iago8PC9UeXBlL1hPYmplY3QvU3VidHlwZS9JbWFnZS9XaWR0aCA1Nzgv+PgolaVRleHQtNS41LjExCnN0YXJ0eHJlZgoyNzAxOQolJUVPRgo="},"qrCode":{"type":"string","description":"QRCode para pagamento com PIX","example":"1234567891098765421br.gov.bcb.pix2573pix.sicoob.com.br/qr/payload/v2/cobv/e736df1b-1389-4b96-a070-c8dddac768de5204000053039865802BR5924NOME COMPLETO6008Brasilia62070503***630435A3"},"numeroContratoCobranca":{"type":"integer","format":"int64","description":"Indicar o id do contatroCobranca","example":1},"descricaoRejeicaoPix":{"type":"string","description":"O motivo pelo qual não foi incluído o QRCode para pagamento com PIX.","example":"Modalidade não permitida para geração de QR Code."}}}}}
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno. -> {"$ref":"MensagensErro"}
## GET /boletos — Consultar boleto
desc: Serviço para consulta de um boleto bancário. Utiliza as informações do beneficiário logado (número da cooperativa, número identificador do beneficiário e conta corrente), juntamente com a informação do identificador do boleto (nosso número), ou da linha digitável ou do código de barras.
params: numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoModalidade(query*) [Identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 3 - CAUCIONADA - 4 - VINCULADA - 5 - CARNÊ DE PAGAMENTOS - 8 - COBRANÇA CONTA CAPITAL]; nossoNumero(query) [Número identificador do boleto no Sisbr. Caso seja infomado, não é necessário infomar a linha digitável ou código de barras.]; linhaDigitavel(query) [Número da linha digitável do boleto com 47 posições. Caso seja informado, não é necessário informar o nosso número ou código de barras.]; codigoBarras(query) [Número de código de barras do boleto com 44 posições.Caso seja informado, não é necessário informar o nosso número ou linha digitável.]; numeroContratoCobranca(query) [Indicar o id do contrato de cobrança]
200: -> {"type":"object","properties":{"resultado":{"type":"object","required":["numeroCliente","codigoModalidade","situacaoBoleto","codigoEspecieDocumento","dataEmissao","nossoNumero","seuNumero","identificacaoBoletoEmpresa","codigoBarras","linhaDigitavel","valor","dataVencimento","numeroParcela","aceite","quantidadeDiasFloat","valorAbatimento","tipoDesconto","tipoMulta","valorMulta","tipoJurosMora","valorJurosMora","pagador"],"properties":{"numeroCliente":{"type":"integer","format":"int32","description":"Número que identifica o contrato do beneficiário.","example":25546454},"codigoModalidade":{"type":"integer","format":"int32","description":"Número que identifica a modalidade do boleto.\n- 1 - SIMPLES COM REGISTRO\n- 3 - CAUCIONADA\n- 4 - VINCULADA\n- 5 - CARNÊ DE PAGAMENTOS \n- 8 - COBRANÇA CONTA CAPITAL","example":1},"numeroContaCorrente":{"type":"integer","format":"int32","description":"Número da Conta Corrente para crédito do boleto."},"codigoEspecieDocumento":{"type":"string","description":"Espécie do documento\n - CH - Cheque\n - DM - Duplicata Mercantil\n - DMI - Duplicata Mercantil Indicação\n - DS - Duplicata de Serviço\n - DSI - Duplicata Serviço Indicação\n - DR - Duplicata Rural\n - LC - Letra de Câmbio\n - NCC - Nota de Crédito Comercial\n - NCE - Nota de Crédito Exportação\n - NCI - Nota de Crédito Industrial\n - NCR - Nota de Crédito Rural\n - NP - Nota Promissória\n - NPR - Nota Promissória Rural\n - TM - Triplicata Mercantil\n - TS - Triplicata de Serviço\n - NS - Nota de Seguro\n - RC - Recibo\n - FAT - Fatura\n - ND - Nota de Débito\n - AP - Apólice de Seguro\n - ME - Mensalidade Escolar\n - PC - Pagamento de Consórcio\n - NF - Nota Fiscal\n - DD - Documento de Dívida\n - CC - Cartão de Crédito\n - BDP - Boleto Proposta\n - OU - Outros","example":"DM"},"dataEmissao":{"type":"string","format":"date","description":"Data de emissão do boleto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"nossoNumero":{"type":"integer","format":"int32","description":"Número que identifica o boleto."},"seuNumero":{"type":"string","description":"Informar o número que identifica o boleto no sistema do beneficiário. `Tamanho máximo 18`","example":"1235512"},"identificacaoBoletoEmpresa":{"type":"string","description":"Destinado para uso da Empresa Cedente para identificação do Boleto","example":"4562"},"codigoBarras":{"type":"string","description":"Número de código de barras do boleto com 44 posições.","example":"07092501614004706610157633070651479470000006"},"linhaDigitavel":{"type":"string","description":"Número da linha digitável do boleto com 47 posições.","example":"42297115040000195441184217468127172300000023124"},"identificacaoEmissaoBoleto":{"type":"integer","description":"Identificação de Emissão do Boleto\n - 1 Banco Emite\n - 2 Cliente Emite","example":1},"identificacaoDistribuicaoBoleto":{"type":"integer","description":"Identificação de Distribuição do Boleto\n - 1 Banco Distribui\n - 2 Cliente Distribui","example":1},"valor":{"type":"number","format":"double","description":"Valor nominal do boleto.","example":156.23},"dataVencimento":{"type":"string","format":"date","description":"Data de vencimento do boleto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"dataLimitePagamento":{"type":"string","format":"date","description":"Data de limite para pagamento do boleto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorAbatimento":{"type":"number","format":"double","description":"Valor do abatimento.","example":1},"tipoDesconto":{"type":"integer","format":"int64","description":"Informar o tipo de desconto atribuido ao boleto.\n - 0 Sem Desconto\n - 1 Valor Fixo Até a Data Informada\n - 2 Percentual até a data informada\n - 3 Valor por antecipação dia corrido\n - 4 Valor por antecipação dia útil\n - 5 Percentual por antecipação dia corrido\n - 6 Percentual por antecipação dia útil","example":1},"dataPrimeiroDesconto":{"type":"string","format":"date","description":"Data do primeiro desconto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorPrimeiroDesconto":{"type":"number","format":"double","description":"Valor do primeiro desconto","example":1},"dataSegundoDesconto":{"type":"string","format":"date","description":"Data do segundo desconto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorSegundoDesconto":{"type":"number","format":"double","description":"Valor do segundo desconto","example":0},"dataTerceiroDesconto":{"type":"string","format":"date","description":"Data do terceiro desconto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorTerceiroDesconto":{"type":"number","format":"double","description":"Valor do terceiro desconto","example":0},"tipoMulta":{"type":"integer","description":"Tipo de Multa\n - 0 Isento\n - 1 Valor Fixo\n - 2 Percentual","example":1},"dataMulta":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.\nFormato: yyyy-MM-dd","example":"2018-09-20"},"valorMulta":{"type":"number","format":"double","description":"Valor da multa.","example":5},"tipoJurosMora":{"type":"integer","description":"Tipo de Juros de Mora\n- 1 Valor por dia\n- 2 Taxa Mensal\n- 3 Isento","example":1},"dataJurosMora":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento. Formato: yyyy-MM-dd","example":"2018-09-20"},"valorJurosMora":{"type":"number","format":"double","description":"Valor do Juros de Mora.","example":4},"numeroParcela":{"type":"integer","format":"int64","description":"Número da parcela.","example":1},"aceite":{"type":"boolean","description":"Identificador do aceite do boleto.","example":true},"numeroDiasNegativacao":{"type":"integer","description":"Número de Dias para Negativação do Boleto","example":60},"numeroDiasProtesto":{"type":"integer","description":"Número de Dias para Protesto do Boleto","example":30},"quantidadeDiasFloat":{"type":"integer","description":"Quantidade de Dias de Float.","example":2},"pagador":{"type":"object","required":["nome","numeroCpfCnpj","endereco","bairro","cidade","uf","cep"],"properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do pagador. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome completo do pagador. `Tamanho máximo 50`","example":"Nome completo do pagador X"},"endereco":{"type":"string","description":"Endereço do pagador.","example":"Endereço do pagador X"},"bairro":{"type":"string","description":"Bairro do pagador.","example":"Bairro do pagador X"},"cidade":{"type":"string","description":"Cidade do pagador.","example":"Cidade do pagador X"},"cep":{"type":"string","description":"CEP do pagador.","example":"00000000"},"uf":{"type":"string","description":"UF do pagador.","example":"DF"},"email":{"type":"string","description":"E-mail do Pagador.","example":"pagador@dominio.com.br"}}},"beneficiarioFinal":{"type":"object","properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 50`","example":"Beneficiário Y"}}},"mensagensInstrucao":{"type":"array","items":{"type":"string","description":"Lista de mensagens de instrução."},"example":["Descrição da Instrução 1","Descrição da Instrução 2","Descrição da Instrução 3","Descrição da Instrução 4","Descrição da Instrução 5"]},"listaHistorico":{"type":"array","items":{"type":"object","required":["dataHistorico","tipoHistorico","descricaoHistorico"],"properties":{"dataHistorico":{"type":"string","format":"date","description":"Data do Hitórico.\nFormato: yyyy-MM-dd\n","example":"2019-05-31"},"tipoHistorico":{"type":"string","description":"Tipo do Histórico.","example":1},"descricaoHistorico":{"type":"string","description":"Descrição do Histórico.","example":"TARIFA - TAR. MANUTENÇÃO DE TÍTULO VENCIDO - R$ 0,75"}}}},"situacaoBoleto":{"type":"string","description":"Descreve a Situação atual do Boleto\n - Em Aberto\n - Baixado\n - Liquidado","example":"Em Aberto"},"rateioCreditos":{"type":"array","items":{"type":"object","required":["numeroBanco","numeroAgencia","numeroContaCorrente","contaPrincipal","codigoTipoValorRateio","valorRateio","nomeTitular"],"properties":{"numeroBanco":{"type":"integer","format":"int32","description":"Número do Banco de Destino","example":33},"numeroAgencia":{"type":"integer","format":"int32","description":"Número da Agência de Destino","example":1},"numeroContaCorrente":{"type":"string","description":"Número da Conta Corrente Destino.","example":"987654"},"contaPrincipal":{"type":"boolean","description":"Identificador de conta principal.","example":true},"codigoTipoValorRateio":{"type":"integer","format":"int32","description":"Tipo de valor do Rateio.\n - 1 Percentual\n - 2 Valor","example":1},"valorRateio":{"type":"string","description":"Valor do rateio.","example":"100"},"codigoTipoCalculoRateio":{"type":"integer","format":"int32","description":"Tipo de cálculo do Rateio.\n - 1 Valor Cobrado","example":1},"numeroCpfCnpjTitular":{"type":"string","description":"CPF ou CNPJ do titular da conta. `Tamanho máximo 14`","example":"111.222.333-00"},"nomeTitular":{"type":"string","description":"Nome completo do titular da conta. `Tamanho máximo 50`","example":"Nome completo do titular X"},"codigoFinalidadeTed":{"type":"string","description":"Código da Finalidade TED.\n - 1 Pagamento de Impostos, Tributos e Taxas\n - 2 Pagamento à Concessionárias de Serviço Público\n - 3 Pagamentos de Dividendos\n - 4 Pagamento de Salários\n - 5 Pagamento de Fornecedores\n - 6 Pagamento de Honorários\n - 7 Pagamento de Aluguéis e Taxas de Condomínio\n - 8 Pagamento de Duplicatas e Títulos\n - 9 Pagamento de Mensalidade Escolar\n - 10 Crédito em Conta\n ...\n - 99999 Outros\n - Para mais informações acesse https://www.bcb.gov.br/estabilidadefinanceira/comunicacaodados","example":"10"},"codigoTipoContaDestinoTed":{"type":"string","description":"Tipo de conta Finalidade TED. `Tamanho máximo 2`\n - CC Conta Corrente\n - CD Conta de Depósito\n - CG Conta garantida","example":"CC"},"quantidadeDiasFloat":{"type":"integer","format":"int32","description":"Quantidade de dias float (não informar junto com dataFloatCredito). `Tamanho máximo 10`","example":1},"dataFloatCredito":{"type":"string","format":"date","description":"Data do float (não informar junto com quantidadeDiasFloat)\nFormato: yyyy-MM-dd","example":"2020-12-30"}}}},"qrCode":{"type":"string","description":"QRCode para pagamento com PIX","example":"1234567891098765421br.gov.bcb.pix2573pix.sicoob.com.br/qr/payload/v2/cobv/e736df1b-1389-4b96-a070-c8dddac768de5204000053039865802BR5924NOME COMPLETO6008Brasilia62070503***630435A3"},"numeroContratoCobranca":{"type":"integer","format":"int64","description":"Indicar o id do contratoCobranca","example":1}}}}}
204: A requisição foi processada com êxito e não está retornando conteúdo.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno. -> {"$ref":"MensagensErro"}
## GET /pagadores/{numeroCpfCnpj}/boletos — Listar Boletos por Pagador
desc: Serviço para listagem de boletos por Pagador.
params: numeroCpfCnpj(path*) [CPF ou CNPJ do pagador. `Tamanho máximo 14`]; numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoSituacao(query) [Código da Situação do Boleto. - 1 Entrada Normal - 2 Baixado - 3 Liquidado]; dataInicio(query) [Data de Vencimento Inicial. Formato: yyyy-MM-dd]; dataFim(query) [Data de Vencimento Final. Formato: yyyy-MM-dd]
200: Solicitação recebida com sucesso. -> {"type":"object","properties":{"resultado":{"type":"array","items":{"type":"object","required":["numeroCliente","codigoModalidade","situacaoBoleto","codigoEspecieDocumento","dataEmissao","nossoNumero","seuNumero","codigoBarras","linhaDigitavel","valor","dataVencimento","numeroParcela","aceite","codigoProtesto","quantidadeDiasFloat","valorAbatimento","tipoMulta","valorMulta","tipoJurosMora","valorJurosMora"],"properties":{"numeroCliente":{"type":"integer","format":"int32","description":"Número que identifica o contrato do beneficiário.","example":25546454},"codigoModalidade":{"type":"integer","format":"int32","description":"Número que identifica a modalidade do boleto.\n- 1 - SIMPLES COM REGISTRO\n- 3 - CAUCIONADA\n- 4 - VINCULADA\n- 5 - CARNÊ DE PAGAMENTOS\n- 8 - COBRANÇA CONTA CAPITAL","example":1},"numeroContaCorrente":{"type":"integer","format":"int32","description":"Número da Conta Corrente para crédito do boleto."},"codigoEspecieDocumento":{"type":"string","description":"Espécie do documento\n - CH - Cheque\n - DM - Duplicata Mercantil\n - DMI - Duplicata Mercantil Indicação\n - DS - Duplicata de Serviço\n - DSI - Duplicata Serviço Indicação\n - DR - Duplicata Rural\n - LC - Letra de Câmbio\n - NCC - Nota de Crédito Comercial\n - NCE - Nota de Crédito Exportação\n - NCI - Nota de Crédito Industrial\n - NCR - Nota de Crédito Rural\n - NP - Nota Promissória\n - NPR - Nota Promissória Rural\n - TM - Triplicata Mercantil\n - TS - Triplicata de Serviço\n - NS - Nota de Seguro\n - RC - Recibo\n - FAT - Fatura\n - ND - Nota de Débito\n - AP - Apólice de Seguro\n - ME - Mensalidade Escolar\n - PC - Pagamento de Consórcio\n - NF - Nota Fiscal\n - DD - Documento de Dívida\n - CC - Cartão de Crédito\n - BDP - Boleto Proposta\n - OU - Outros","example":"DM"},"dataEmissao":{"type":"string","format":"date","description":"Data de emissão do boleto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"nossoNumero":{"type":"integer","format":"int32","description":"Número que identifica o boleto."},"seuNumero":{"type":"string","description":"Informar o número que identifica o boleto no sistema do beneficiário. `Tamanho máximo 18`","example":"1235512"},"identificacaoBoletoEmpresa":{"type":"string","description":"Destinado para uso da Empresa Cedente para identificação do Boleto","example":"4562"},"codigoBarras":{"type":"string","description":"Número de código de barras do boleto com 44 posições.","example":"07092501614004706610157633070651479470000006500"},"linhaDigitavel":{"type":"string","description":"Número da linha digitável do boleto com 47 posições.","example":"42297115040000195441184217468127172300000023124"},"valor":{"type":"number","format":"double","description":"Valor nominal do boleto.","example":156.23},"dataVencimento":{"type":"string","format":"date","description":"Data de vencimento do boleto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorAbatimento":{"type":"number","format":"double","description":"Valor do abatimento.","example":1},"dataPrimeiroDesconto":{"type":"string","format":"date","description":"Data do primeiro desconto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorPrimeiroDesconto":{"type":"number","format":"double","description":"Valor do primeiro desconto","example":1},"dataSegundoDesconto":{"type":"string","format":"date","description":"Data do segundo desconto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorSegundoDesconto":{"type":"number","format":"double","description":"Valor do segundo desconto","example":0},"dataTerceiroDesconto":{"type":"string","format":"date","description":"Data do terceiro desconto\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorTerceiroDesconto":{"type":"number","format":"double","description":"Valor do terceiro desconto","example":0},"tipoMulta":{"type":"integer","description":"Tipo de Multa\n - 0 Isento\n - 1 Valor Fixo\n - 2 Percentual","example":1},"dataMulta":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.\n\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorMulta":{"type":"number","format":"double","description":"Valor da multa.","example":5},"tipoJurosMora":{"type":"integer","description":"Tipo de Juros de Mora\n- 1 Valor por dia\n- 2 Taxa Mensal\n- 3 Isento","example":1},"dataJurosMora":{"type":"string","format":"date","description":"Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.\n\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorJurosMora":{"type":"number","format":"double","description":"Valor do Juros de Mora.","example":4},"numeroParcela":{"type":"integer","format":"int64","description":"Número da parcela.","example":1},"aceite":{"type":"boolean","description":"Identificador do aceite do boleto.","example":true},"codigoNegativacao":{"type":"integer","description":"Código de Negativação do Boleto\n - 2 Negativar Dias Úteis\n - 3 Não Negativar","example":2},"codigoProtesto":{"type":"integer","description":"Código de Protesto do Boleto\n - 1 Protestar Dias Corridos\n - 2 Protestar Dias Úteis\n - 3 Não Protestar","example":1},"quantidadeDiasFloat":{"type":"integer","description":"Quantidade de Dias de Float.","example":2},"pagador":{"type":"object","properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do pagador. `Tamanho máximo 14`","example":"98765432185"},"nome":{"type":"string","description":"Nome completo do pagador. `Tamanho máximo 50`","example":"Marcelo dos Santos"}}},"beneficiarioFinal":{"type":"object","properties":{"nome":{"type":"string","description":"Nome do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 50`","example":"Lucas de Lima"}}},"mensagensInstrucao":{"type":"array","items":{"type":"string","description":"Lista de mensagens de instrução."},"example":["Descrição da Instrução 1","Descrição da Instrução 2","Descrição da Instrução 3","Descrição da Instrução 4","Descrição da Instrução 5"]},"situacaoBoleto":{"type":"string","description":"Descreve a Situação atual do Boleto","example":"Liquidado"},"qrCode":{"type":"string","description":"QRCode para pagamento com PIX","example":"00020101021226950014br.gov.bcb.pix2573pix.sicoob.com.br/qr/payload/v2/cobv/e736df1b-1389-4b96-a070-c8dddac768de5204000053039865802BR5924JULIO PEREIRA DE OLIVEIRA6008Brasilia62070503***630435A3"},"numeroContratoCobranca":{"type":"integer","format":"int64","description":"Indicar o id do contratoCobranca","example":1},"tipoDesconto":{"type":"integer","format":"int64","description":"Informar o tipo de desconto a ser aplicado no boleto.\n- 0 Sem Desconto\n- 1 Valor Fixo Até a Data Informada\n- 2 Percentual até a data informada\n- 3 Valor por antecipação dia corrido\n- 4 Valor por antecipação dia útil\n- 5 Percentual por antecipação dia corrido\n- 6 Percentual por antecipação dia útil"}}}}}}
204: A requisição foi processada com êxito e não está retornando conteúdo.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno. -> {"$ref":"MensagensErro"}
## GET /boletos/segunda-via — Emitir segunda via de um boleto
desc: Serviço para emissão da segunda via de boleto já registrado. Utiliza as informações do beneficiário logado (número da cooperativa, número identificador do beneficiário e conta corrente), juntamente com a informação do identificador do boleto (nosso número), ou da linha digitável ou do código de barras. Quando informados código de barras ou linha digitável, a pesquisa é realizada prioritariamente por estes parâmetros.
params: numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoModalidade(query*) [Identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 3 - CAUCIONADA - 4 - VINCULADA - 5 - CARNÊ DE PAGAMENTOS - 8 - COBRANÇA CONTA CAPITAL]; nossoNumero(query) [Número identificador do boleto no Sisbr.Caso seja informado, não é necessário informar a linha digitável ou código de barras.]; linhaDigitavel(query) [Número da linha digitável do boleto com 47 posições.Caso seja informado, não é necessário informar o nosso número ou código de barras.]; codigoBarras(query) [Número de código de barras do boleto com 44 posições.Caso seja informado, não é necessário informar o nosso número ou a linha digitável.]; gerarPdf(query) [Identificador para o sistema devolver ou não o PDF do Boleto. O PDF será retornado na Base64.]; numeroContratoCobranca(query) [Indicar o id do contrato de cobrança]; tipoFormularioImpressaoPDF(query) [Indicar o tipo de formulário 1-SEM ENVELOPAMENTO - A4; 2-SEM ENVELOPAMENTO - A4 (3 VIAS); 3-AUTO ENVELOPÁVEL - A4; Se não informar fica 1 o padrão.]
200: Solicitação recebida com sucesso. -> {"type":"object","properties":{"resultado":{"type":"object","required":["codigoModalidade","codigoEspecieDocumento","dataEmissao","nossoNumero","seuNumero","codigoBarras","linhaDigitavel","valor","numeroParcela","aceite","tipoDesconto","dataVencimento","valorAbatimento","tipoMulta","tipoJurosMora","numeroCliente","pagador"],"properties":{"numeroCliente":{"type":"integer","format":"int32","description":"Número que identifica o contrato do beneficiário.","example":25546454},"codigoModalidade":{"type":"integer","format":"int32","description":"Número que identifica a modalidade do boleto.\n- 1 - SIMPLES COM REGISTRO\n- 3 - CAUCIONADA\n- 4 - VINCULADA\n- 5 - CARNÊ DE PAGAMENTOS \n- 8 - COBRANÇA CONTA CAPITAL","example":1},"codigoEspecieDocumento":{"type":"string","description":"Espécie do documento\n - CH - Cheque\n - DM - Duplicata Mercantil\n - DMI - Duplicata Mercantil Indicação\n - DS - Duplicata de Serviço\n - DSI - Duplicata Serviço Indicação\n - DR - Duplicata Rural\n - LC - Letra de Câmbio\n - NCC - Nota de Crédito Comercial\n - NCE - Nota de Crédito Exportação\n - NCI - Nota de Crédito Industrial\n - NCR - Nota de Crédito Rural\n - NP - Nota Promissória\n - NPR - Nota Promissória Rural\n - TM - Triplicata Mercantil\n - TS - Triplicata de Serviço\n - NS - Nota de Seguro\n - RC - Recibo\n - FAT - Fatura\n - ND - Nota de Débito\n - AP - Apólice de Seguro\n - ME - Mensalidade Escolar\n - PC - Pagamento de Consórcio\n - NF - Nota Fiscal\n - DD - Documento de Dívida\n - CC - Cartão de Crédito\n - BDP - Boleto Proposta\n - OU - Outros","example":"DM"},"dataEmissao":{"type":"string","format":"date","description":"Data de emissão do boleto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"nossoNumero":{"type":"integer","format":"int32","description":"Número que identifica o boleto no Sisbr."},"seuNumero":{"type":"string","description":"Informar o número que identifica o boleto no sistema do beneficiário.","example":"1235512"},"codigoBarras":{"type":"string","description":"Número de código de barras do boleto com 44 posições.","example":"01234567890123456789012345678901234567890123"},"linhaDigitavel":{"type":"string","description":"Número da linha digitável do boleto com 47 posições.","example":"01234567890123456789012345678901234567890123456"},"valor":{"type":"number","format":"double","description":"Valor nominal do boleto.","example":156.23},"dataVencimento":{"type":"string","format":"date","description":"Data de vencimento do boleto.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"valorAbatimento":{"type":"number","format":"double","description":"Valor do abatimento.","example":1},"numeroParcela":{"type":"integer","format":"int64","description":"Número da parcela do boleto.","example":1},"aceite":{"type":"boolean","description":"Identificador do aceite do boleto.","example":true},"tipoMulta":{"type":"integer","description":"Tipo de Multa.\n - 0 Isento\n - 1 Valor Fixo\n - 2 Percentual","example":1},"valorMulta":{"type":"number","format":"double","description":"Valor da multa.","example":5.01},"tipoJurosMora":{"type":"integer","description":"Tipo de Juros de Mora\n- 1 Valor por dia\n- 2 Taxa Mensal\n- 3 Isento","example":1},"valorJurosMora":{"type":"number","format":"double","description":"Valor do Juros de Mora.","example":4},"pagador":{"type":"object","required":["nome","numeroCpfCnpj","endereco","bairro","cidade","uf","cep"],"properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do pagador. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome completo do pagador. `Tamanho máximo 50`","example":"Nome completo do pagador X"},"endereco":{"type":"string","description":"Endereço do pagador.","example":"Endereço do pagador X"},"bairro":{"type":"string","description":"Bairro do pagador.","example":"Bairro do pagador X"},"cidade":{"type":"string","description":"Cidade do pagador.","example":"Cidade do pagador X"},"cep":{"type":"string","description":"CEP do pagador.","example":"00000000"},"uf":{"type":"string","description":"UF do pagador.","example":"DF"},"email":{"type":"string","description":"E-mail do Pagador.","example":"pagador@dominio.com.br"}}},"beneficiarioFinal":{"type":"object","properties":{"numeroCpfCnpj":{"type":"string","description":"CPF ou CNPJ do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 14`","example":"11122233300"},"nome":{"type":"string","description":"Nome do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 50`","example":"Beneficiário Y"}}},"mensagensInstrucao":{"type":"array","items":{"type":"string","description":"Lista de mensagens de instrução."},"example":["Descrição da Instrução 1","Descrição da Instrução 2","Descrição da Instrução 3","Descrição da Instrução 4","Descrição da Instrução 5"]},"pdfBoleto":{"type":"string","description":"String na Base64 do PDF do Boleto.","example":"JVBERi0xLjQKJeLjz9MKMyAwIG9iago8PC9UeXBlL1hPYmplY3QvU3VidHlwZS9JbWFnZS9XaWR0aCA1Nzgv+PgolaVRleHQtNS41LjExCnN0YXJ0eHJlZgoyNzAxOQolJUVPRgo="},"qrCode":{"type":"string","description":"QRCode para pagamento com PIX","example":"1234567891098765421br.gov.bcb.pix2573pix.sicoob.com.br/qr/payload/v2/cobv/e736df1b-1389-4b96-a070-c8dddac768de5204000053039865802BR5924NOME COMPLETO6008Brasilia62070503***630435A3"},"numeroContratoCobranca":{"type":"integer","format":"int64","description":"Indicar o id do contratoCobranca","example":1},"tipoDesconto":{"type":"integer","format":"int64","description":"Informar o tipo de desconto a ser aplicado no boleto.\n- 0 Sem Desconto\n- 1 Valor Fixo Até a Data Informada\n- 2 Percentual até a data informada\n- 3 Valor por antecipação dia corrido\n- 4 Valor por antecipação dia útil\n- 5 Percentual por antecipação dia corrido\n- 6 Percentual por antecipação dia útil"}}}}}
204: A requisição foi processada com êxito e não está retornando conteúdo.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno. -> {"$ref":"MensagensErro"}
## GET /boletos/faixas-nosso-numero — Consulta de dados de faixas de nosso número disponíveis.
desc: Serviço para consulta de dados de faixas de nosso número disponíveis. Quando o campo validaDigitoVerificadorNossoNumero retornar o valor "false" a faixa "numeroInicial" e "numeroFinal" refere-se a numeração final (exemplo: 10 e 15 - utilização: 1-0 1-1 1-2 1-3 1-4 1-5). Mas se o campo validaDigitoVerificadorNossoNumero retornar o valor "true" a faixa "numeroInicial" e "numeroFinal" deverá ser calculado o DV (exemplo: 10 e 15 - utilização: 10-4 11-8 12-0 13-1 14-7 15-9).
params: numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoModalidade(query*) [Identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 3 - CAUCIONADA - 4 - VINCULADA - 8 - COBRANÇA CONTA CAPITAL]; quantidade(query*) [Quantidade mínima de nosso números que devem estar disponíveis na faixa a ser pesquisada.]; numeroContratoCobranca(query) [Indicar o id do contrato de cobrança]
200: Solicitação recebida com sucesso. -> {"type":"object","properties":{"resultado":{"type":"array","items":{"$ref":"FaixaNossoNumero"}}}}
204: A requisição foi processada com êxito e não está retornando conteúdo.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno. -> {"$ref":"MensagensErro"}
## PATCH /boletos/{nossoNumero} — Alterar dados de um boleto
desc: Serviço para alteração de dados de boleto já registrado. Deve ser feita a alteração de somente um objeto do boleto por requisição. **Objetos de alteração do boleto:** - seuNumero - desconto - abatimento - multa - jurosMora - rateioCredito - pix - prorrogacaoVencimento - prorrogacaoLimitePagamento
params: nossoNumero(path*) [Número que identifica o boleto de cobrança no Sisbr]; boleto(body*:BoletoAlteracao) [Informações do boleto de cobrança]
204: Alteração realizada com sucesso.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## POST /boletos/{nossoNumero}/baixar — Comandar a baixa de boletos
desc: Serviço para comandar a baixa de boletos informados.
params: nossoNumero(path*) [Número que identifica o boleto de cobrança no Sisbr]; boleto(body*:BoletoBaixa) [Informações do boleto de cobrança]
204: Solicitação recebida com sucesso.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## PUT /pagadores — Alterar informações do cadastro do pagador.
desc: Serviço para alterar informações do cadastro do pagador.
params: pagador(body*:Pagador) [Informações do pagador.]
204: Solicitação recebida com sucesso.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## POST /boletos/{nossoNumero}/negativacoes — Negativar pagadores de boletos
desc: Serviço para indicar a negativação de pagadores de boletos informados. A negativação é o registro de pendências ou restrições nos órgãos de proteção ao crédito. No Sicoob, o parceiro para este serviço é o SERASA.
params: nossoNumero(path*) [Número que identifica o boleto de cobrança no Sisbr]; boletos(body*:Negativacao) [Informações do boleto de cobrança.]
204: Solicitação recebida com sucesso.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## PATCH /boletos/{nossoNumero}/negativacoes — Cancelar o apontamento da negativação de pagadores de boletos
desc: Serviço para cancelar o apontamento da negativação de pagadores de boletos informados. O boleto não será enviado ao serviço de proteção ao crédito.
params: nossoNumero(path*) [Número que identifica o boleto de cobrança no Sisbr]; boleto(body*:Negativacao) [Informações do boleto.]
204: Solicitação recebida com sucesso.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## DELETE /boletos/{nossoNumero}/negativacoes — Baixar a negativação de pag


## POST /boletos/movimentacoes — Solicitar a movimentação da carteira de cobrança registrada para beneficiário informado
desc: Serviço para solicitar a movimentação da carteira de cobrança registrada para beneficiário informado. Os movimentos disponíveis para solicitação são 1. Entrada 2. Prorrogação 3. A Vencer 4. Vencido 5. Liquidação 6. Baixa 7. Vinculado Operações Crédito * As consultas estão limitadas em um período máximo de 2 dias.
params: solicitacao(body*) [Informações da solicitação de movimentação de cobrança.]
200: -> {"type":"object","properties":{"resultado":{"type":"object","required":["mensagem","codigoSolicitacao"],"properties":{"mensagem":{"type":"string","description":"Mensagem da solicitação.","example":"Solicitação recebida com sucesso. Utilize o 'Código da Solicitação' para verificar se já foi processada."},"codigoSolicitacao":{"type":"integer","format":"int32","description":"Código da Solicitação.","example":"132"}}}}}
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## GET /boletos/movimentacoes — Consultar a situação da solicitação da movimentação
desc: Serviço para consultar a situação da solicitação da movimentação.
params: numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoSolicitacao(query*) [Código da solicitação que deseja consultar a quantidade de arquivos que serão gerados]
200: Solicitação recebida com sucesso. -> {"type":"object","properties":{"resultado":{"type":"object","required":["quantidadeArquivo","quantidadeTotalRegistros","idArquivos"],"properties":{"quantidadeTotalRegistros":{"type":"integer","description":"Quantidade Total de Registos encontrados para a movimentação solicitada.","example":"1.500.000"},"quantidadeRegistrosArquivo":{"type":"integer","description":"Quantidade Máxima de registos por arquivo.","example":500000},"quantidadeArquivo":{"type":"integer","description":"Quantidade de arquivo(s) da movimentação retornada na consulta.","example":3},"idArquivos":{"type":"array","items":{"type":"integer","format":"int32","description":"ID do(s) a…
204: A requisição foi processada com êxito e não está retornando conteúdo.
400: Possíveis erros de negócio. -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## GET /boletos/movimentacoes/download — Download do(s) arquivo(s) de movimentação.
desc: Serviço para obter um arquivo de movimentação.
params: numeroCliente(query*) [Número que identifica o contrato do beneficiário no Sisbr.]; codigoSolicitacao(query*) [Código da solicitação que deseja consultar a quantidade de arquivos que serão gerados]; idArquivo(query*) [ID do arquivo para download]
200: -> {"type":"object","properties":{"resultado":{"type":"object","required":["arquivo","nomeArquivo"],"properties":{"arquivo":{"type":"string","description":"O arquivo será retornado na extensão ZIP e na Base64. UTF8\n - Exemplo decodificado (atributos serão retornados conforme tipo de movimento)\n ```\n [\n {\n \"codigoTipoMovimento\": [[integer]]\n \"siglaMovimento\": [[string]],\n \"dataInicioMovimento\": [[yyyy-MM-ddTHH:mm:ss-03:00]],\n \"dataFimMovimento\": [[yyyy-MM-ddTHH:mm:ss-03:00]],\n \"numeroCliente\": [[integer]],\n \"numeroContrato\": [[integer]],\n \"modalidade\": [[integer]],\n \"numeroTitulo\": [[intege…
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## POST /webhooks — Cadastrar um webhook para receber notificações de acordo com o tipo de movimento.
desc: Este serviço permite cadastrar uma URL que será notificada sempre que ocorrer um evento associado a um tipo de movimento. O webhook pode ser configurado para o período de movimentação atual (D0).
params: webhook(body*:WebhookCadastro) [Informações do webhook para o cadastro.]
201: Webhook cadastrado com sucesso. -> {"type":"object","properties":{"resultado":{"type":"object","required":["idWebhook"],"properties":{"idWebhook":{"type":"integer","format":"int64","description":"Identificador único do webhook.","example":1234}}}}}
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## GET /webhooks — Consultar os webhooks cadastrados.
desc: Serviço para consultar os detalhes dos webhooks cadastrados.
params: idWebhook(query) [Identificador único do webhook.]; codigoTipoMovimento(query) [Código do tipo de movimento do webhook. 7 - Pagamento (Baixa operacional)]
200: Consulta realizada com sucesso. -> {"type":"object","properties":{"resultado":{"type":"array","items":{"$ref":"Webhook"}}}}
204: A consulta foi realizada com sucesso e não retornou registros.
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## PATCH /webhooks/{idWebhook} — Atualizar um webhook cadastrado.
desc: Serviço de atualização de webhook. Ao modificar a URL, a situação do webhook será automaticamente alterada para '1 - Aguardando validação' e permanecerá assim até que a nova URL seja validada com sucesso.
params: idWebhook(path*) [Identificador único do webhook.]; webhook(body*:WebhookAlteracao) [Informações do webhook para atualização.]
204: Webhook atualizado com sucesso.
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## DELETE /webhooks/{idWebhook} — Excluir um webhook.
desc: Serviço responsável por remover permanentemente um webhook registrado, encerrando o envio de notificações para a URL vinculada."
params: idWebhook(path*) [Identificador único do webhook.]
204: Webhook excluído com sucesso.
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## PATCH /webhooks/{idWebhook}/reativar — Reativar um webhook inativo.
desc: Serviço de reativação de webhook desativado, restabelecendo o recebimento de notificações. A situação do webhook será atualizada para '1 - Aguardando validação' e permanecerá assim até que a URL seja validada com sucesso.
params: idWebhook(path*) [Identificador único do webhook.]
204: Webhook reativado com sucesso.
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## GET /webhooks/{idWebhook}/solicitacoes — Consultar solicitações de um webhook.
desc: Consulta as solicitações de notificação para um webhook com base na data de solicitação informada. Retorna o histórico das tentativas de notificação, incluindo o status e a resposta da requisição.
params: idWebhook(path*) [Identificador único do webhook.]; dataSolicitacao(query*) [Data da solicitação. Formato: yyyy-MM-dd]; pagina(query) [Número da página a ser consultada.]; codigoSolicitacaoSituacao(query) [Código da situação da solicitação do webhook. - 2 - Aguardando envio - 3 - Enviado com sucesso - 6 - Erro no envio]; codigoBarras(query) [Código de barras do boleto presente na notificação webhook]; nossoNumero(query) [Nosso número do boleto presente na notificação webhook]
200: Consulta realizada com sucesso. -> {"type":"object","properties":{"resultado":{"$ref":"WebhookSolicitacoes"}}}
400: Erro de negócio -> {"$ref":"MensagensErro"}
406: Possíveis erros de inconsistência nos dados passados. -> {"$ref":"MensagensErro"}
500: Erro interno -> {"$ref":"MensagensErro"}
## GET /health — Verifica a disponibilidade da API
desc: Serviço para verificar a disponibilidade da API.
params:
200: Consulta realizada com sucesso -> {"type":"object","properties":{"status":{"type":"string","description":"Status geral da aplicação","example":"UP"},"RestHealthCheck":{"type":"object","properties":{"name":{"type":"string","description":"Nome do componente verificado","example":"api-rest"},"description":{"type":"string","description":"Descrição do componente","example":"Modulo WEB/REST da aplicacao."},"status":{"type":"string","description":"Status do componente","example":"UP"}}}}}
# DEFINITIONS
## Webhook
- idWebhook* (integer int64): Identificador único do webhook
- url* (string): URL do webhook. A URL deve ser https.
- email (string): E-mail associado ao webhook
- codigoTipoMovimento* (integer int32): Código do tipo de movimento do webhook. 7 - Pagamento (Baixa operacional)
- descricaoTipoMovimento* (string): Descrição do tipo de movimento
- codigoPeriodoMovimento* (integer int32): Código do período de movimento - 1 - Movimento atual (D0)
- descricaoPeriodoMovimento* (string): Descrição do período de movimento
- codigoSituacao* (integer int32): Código da situação do webhook - 1 - Aguardando validação - 2 - Validado com sucesso - 3 - Inativo
- descricaoSituacao* (string): Descrição da situação
- dataHoraCadastro* (string date-time): Data e hora de cadastro Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- dataHoraUltimaAlteracao (string date-time): Data e hora da última alteração Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- dataHoraInativacao (string date-time): Data e hora de inativação Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- descricaoMotivoInativacao (string): Descrição do motivo de inativação
## WebhookCadastro
- url* (string): URL do webhook
- codigoTipoMovimento* (integer int32): Código do tipo de movimento do webhook. 7 - Pagamento (Baixa operacional)
- codigoPeriodoMovimento* (integer int32): Código do período de movimento - 1 - Movimento atual (D0)
- email (string): E-mail do associado
## WebhookAlteracao
- url* (string): URL do webhook
- email (string): Email associado ao webhook
## WebhookSolicitacoes
- paginaAtual* (integer int32): Número da página atual
- totalPaginas* (integer int32): Total de páginas
- totalRegistros* (integer int32): Total de registros
- webhookSolicitacoes (array[object]):
- codigoWebhookSituacao* (integer int32): Código da situação do webhook - 1 - Aguardando validação - 2 - Validado com sucesso - 3 - Inativo
- descricaoWebhookSituacao* (string): Descrição da situação do webhook
- codigoSolicitacaoSituacao* (integer int32): Código da situação da solicitação do webhook. - 2 - Aguardando envio - 3 - Enviado com sucesso - 6 - Erro no envio
- descricaoSolicitacaoSituacao* (string): Descrição da situação da solicitação
- codigoTipoMovimento* (integer int32): Código do tipo de movimento do webhook. 7 - Pagamento (Baixa operacional)
- descricaoTipoMovimento* (string): Descrição do tipo de movimento
- codigoPeriodoMovimento* (integer int32): Código do período de movimento - 1 - Movimento atual (D0)
- descricaoPeriodoMovimento* (string): Descrição do período de movimento
- descricaoErroProcessamento (string): Descrição do erro de processamento da solicitação
- dataHoraCadastro* (string date-time): Data e hora de cadastro Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- validacaoWebhook* (boolean): Indica se a solicitação é uma validação da url webhook
- nossoNumero (integer int64): Número que identifica o boleto de cobrança no Sisbr.
- codigoBarras (string): Número de código de barras do boleto com 44 posições.
- webhookNotificacoes (array[object]):
- url* (string): URL do webhook
- dataHoraInicio* (string date-time): Data e hora de início da notificação Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- dataHoraFim (string date-time): Data e hora de fim da notificação Formato: yyyy-MM-ddTHH:mm:ss.SSSZ
- tempoComunicao (integer int32): Tempo de comunicação em segundos
- codigoStatusRequisicao (integer int32): Código do status da requisição
- descricaoCodigoStatusRequisicao (string): Descrição do status de retorno
## Boleto
- numeroCliente* (integer int32): Número que identifica o contrato do beneficiário no Sisbr.
- codigoModalidade* (integer int32): Número que identifica a modalidade do boleto. Informar - 1 - SIMPLES COM REGISTRO
- numeroContaCorrente* (integer int32): Número da Conta Corrente onde será realizado o crédito da liquidação do boleto.
- dataEmissao* (string date): Data de emissão do boleto. Formato: yyyy-MM-dd
- nossoNumero (integer int32): Número que identifica o boleto de cobrança no Sisbr. Caso deseje, o beneficiário poderá informar o nossoNumero.
- seuNumero* (string): Número identificador do boleto no sistema do beneficiário. `Tamanho máximo 18`
- identificacaoBoletoEmpresa (string): Campo destinado para uso da empresa do beneficiário para identificação do boleto. `Tamanho máximo 25`
- identificacaoEmissaoBoleto* (integer): Código de identificação de emissão do boleto. Informar os valores listados abaixo. - 1 Banco Emite - 2 Cliente Emite
- identificacaoDistribuicaoBoleto* (integer): Código de identificação de distribuição do boleto. Informar os valores listados abaixo. - 1 Banco Distribui - 2 Cliente Distribui
- valor* (number double): Valor nominal do boleto.
- dataVencimento* (string date): Data de vencimento do boleto. Formato: yyyy-MM-dd
- dataLimitePagamento (string date): Data de limite para pagamento do boleto. Formato: yyyy-MM-dd
- valorAbatimento (number double): Valor do abatimento a ser aplicado no boleto.
- tipoDesconto* (integer int64): Informar o tipo de desconto atribuido ao boleto. - 0 Sem Desconto - 1 Valor Fixo Até a Data Informada - 2 Percentual até a data informada - 3 Valor por antecipação dia corrido - 4 Valor por antecipação dia útil - 5 Percentual por antecipação dia corrido - 6 Percentual por antecipação dia útil
- dataPrimeiroDesconto (string date): Data do primeiro desconto. Deve ser informado caso o tipo de desconto seja diferente de 0. Formato: yyyy-MM-dd
- valorPrimeiroDesconto (number double): Valor do primeiro desconto. Deve ser informado caso a data do primeiro desconto seja preenchida.
- dataSegundoDesconto (string date): Data do segundo desconto. Formato: yyyy-MM-dd
- valorSegundoDesconto (number double): Valor do segundo desconto. Deve ser informado caso a data do segundo desconto seja preenchida.
- dataTerceiroDesconto (string date): Data do terceiro desconto. Formato: yyyy-MM-dd
- valorTerceiroDesconto (number double): Valor do terceiro desconto.Deve ser preenchido caso a data do terceiro desconto seja preenchida.
- tipoMulta* (integer): Tipo de multa a ser aplicado no boleto. Informar os valores listados abaixo. - 0 Isento - 1 Valor Fixo - 2 Percentual
- dataMulta (string date): Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento. Formato: yyyy-MM-dd
- valorMulta (number double): Valor da multa. Deve ser preenchido caso o campo dataMulta seja preenchido.
- tipoJurosMora* (integer): Tipo de juros de mora. Informar os valores listados abaixo. - 1 Valor por dia - 2 Taxa Mensal - 3 Isento
- dataJurosMora (string date): Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento. Formato: yyyy-MM-dd
- valorJurosMora (number double): Valor do juros de mora. Deve ser preenchido caso o campo dataJurosMora seja preenchido.
- numeroParcela* (integer int64): Número da parcela do boleto.Valor máximo permitido '99'.
- aceite (boolean): Identificador do aceite do boleto.
- codigoNegativacao (integer): Código de negativação do boleto. Informar os valores abaixo. - 2 Negativar Dias Úteis - 3 Não Negativar
- numeroDiasNegativacao (integer): Número de dias para negativação do boleto. Deve ser preenchido caso o campo codigoNegativacao seja igual a '2'. `Tamanho máximo 99`
- codigoProtesto (integer): Código de protesto do boleto. Informar os valores abaixo. - 1 Protestar Dias Corridos - 2 Protestar Dias Úteis - 3 Não Protestar
- numeroDiasProtesto (integer): Número de dias para protesto do boleto. Deve ser preenchido caso o campo codigoProtesto seja '1'. `Tamanho máximo 99`
- pagador* (object):
- numeroCpfCnpj* (string): CPF ou CNPJ do pagador do boleto de cobrança. `Tamanho máximo 14`
- nome* (string): Nome completo do pagador do boleto de cobrança. `Tamanho máximo 50`
- endereco* (string): Endereço do pagador do boleto de cobrança. `Tamanho máximo 40`
- bairro* (string): Bairro do pagador do boleto de cobrança. `Tamanho máximo 30`
- cidade* (string): Cidade do pagador do boleto de cobrança. `Tamanho máximo 40`
- cep* (string): CEP do pagador. `Tamanho máximo 8`
- uf* (string): UF do pagador. `Tamanho máximo 2`
- email (string): E-mail do pagador.
- beneficiarioFinal (object):
- numeroCpfCnpj (string): CPF ou CNPJ do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 14`
- nome (string): Nome do Beneficário Final. Antigo Sacador Avalista. `Tamanho máximo 40`
- mensagensInstrucao (array[string]):
- gerarPdf (boolean): Identificador para o sistema devolver ou não o PDF do Boleto. O PDF será retornado na Base64.
- rateioCreditos (array[RateioCredito]):
- codigoCadastrarPIX (integer int16): Indicar uma das opções - 0 Padrão - 1 Com Pix - 2 Sem Pix
- numeroContratoCobranca (integer int64): Indicar o id do contrato Cobranca
- tipoFormularioImpressaoPDF (integer int16): Indicar o tipo de formulário 1-SEM ENVELOPAMENTO - A4; 2-SEM ENVELOPAMENTO - A4 (3 VIAS); 3-AUTO ENVELOPÁVEL - A4; Se não informar fica 1 o padrão.
## Negativacao
- numeroCliente* (integer int32): Número que identifica o contrato do beneficiário no Sisbr.
- codigoModalidade* (number): Número que identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 5 - CARNÊ DE PAGAMENTOS
- numeroContratoCobranca (integer int64): Indicar o id do contatroCobranca
## Protesto
- numeroCliente* (integer int32): Número que identifica o contrato do beneficiário no Sisbr.
- codigoModalidade* (number): Número que identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 2 - SIMPLES SEM REGISTRO - 5 - CARNÊ DE PAGAMENTOS - 12 - COBRANÇA RETORNADA PARA SIMPLES
- numeroContratoCobranca (integer int64): Indicar o id do contratoCobranca
## Pagador
- numeroCliente* (integer int32): Número que identifica o contrato do beneficiário.
- numeroCpfCnpj* (string): CPF ou CNPJ do pagador do boleto de cobrança. `Tamanho máximo 14`
- nome* (string): Nome completo do pagador do boleto de cobrança. `Tamanho máximo 50`
- endereco* (string): Endereço do pagador do boleto de cobrança.
- bairro* (string): Bairro do pagador do boleto de cobrança.
- cidade* (string): Cidade do pagador do boleto de cobrança.
- cep* (string): CEP do pagador do boleto de cobrança.
- uf* (string): UF do pagador do boleto de cobrança.
- email (string): E-mail do Pagador.
## RateioCredito
- numeroBanco* (integer int32): Número do Banco de Destino
- numeroAgencia* (integer int32): Número da Agência de Destino
- numeroContaCorrente* (string): Número da Conta Corrente Destino.
- contaPrincipal* (boolean): Identificador de conta principal.
- codigoTipoValorRateio* (integer int32): Tipo de valor do Rateio. - 1 Percentual - 2 Valor
- valorRateio* (string): Valor do rateio.
- codigoTipoCalculoRateio* (integer int32): Tipo de cálculo do Rateio. - 1 Valor Cobrado
- numeroCpfCnpjTitular* (string): CPF ou CNPJ do titular da conta. `Tamanho máximo 14`
- nomeTitular* (string): Nome completo do titular da conta. `Tamanho máximo 50`
- codigoTipoContaDestinoTed* (string): Tipo de conta Finalidade TED. `Tamanho máximo 2` - CC Conta Corrente - CD Conta de Depósito - CG Conta garantida
- quantidadeDiasFloat (integer int32): Quantidade de dias float (não informar junto com dataFloatCredito). `Tamanho máximo 10`
- dataFloatCredito (string date): Data do float (não informar junto com quantidadeDiasFloat) Formato: yyyy-MM-dd
## FaixaNossoNumero
- numeroCliente* (integer int32): Número do contrato
- nomeCliente* (string): Nome do cliente
- numeroInicial* (integer int32): Número do início da faixa
- numeroFinal* (integer int32): Número do final da faixa
- quantidade* (integer int32): Quantidade
- numeroContratoCobranca (integer int64): Indicar o id do contratoCobranca
- validaDigitoVerificadorNossoNumero* (boolean): Indica que o contrato esta habilitado para validar o DV do NN.
## BoletoAlteracao
- numeroCliente* (integer int64): Número que identifica o contrato do beneficiário no Sisbr.
- codigoModalidade* (integer int32): Número que identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 3 - CAUCIONADA - 4 - VINCULADA - 5 - CARNÊ DE PAGAMENTOS - 8 - COBRANÇA CONTA CAPITAL
- numeroContratoCobranca (integer int64): Indicar o id do contatroCobranca
- especieDocumento (object):
- seuNumero (object):
- seuNumero* (string): Número do boleto no sistema do beneficiário. `Tamanho máximo 18`
- identificacaoBoletoEmpresa (string): Número de controle do boleto determinado pelo beneficiário.
- desconto (object):
- tipoDesconto* (integer int64): Informar o tipo de desconto atribuido ao boleto. - 0 Sem Desconto - 1 Valor Fixo Até a Data Informada - 2 Percentual até a data informada - 3 Valor por antecipação dia corrido - 4 Valor por antecipação dia útil - 5 Percentual por antecipação dia corrido - 6 Percentual por antecipação dia útil
- dataPrimeiroDesconto (string date): Data do primeiro desconto.
- valorPrimeiroDesconto (number double): Valor do primeiro desconto.
- dataSegundoDesconto (string date): Data do segundo desconto.
- valorSegundoDesconto (number double): Valor do segundo desconto.
- dataTerceiroDesconto (string date): Data do terceiro desconto.
- valorTerceiroDesconto (number double): Valor do terceiro desconto.
- abatimento (object):
- valorAbatimento* (number double): Valor do abatimento.
- multa (object):
- tipoMulta* (integer): Tipo de Multa - 0 Isento - 1 Valor Fixo - 2 Percentual
- dataMulta (string date): Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.
- valorMulta (number double): Valor da multa.
- jurosMora (object):
- tipoJurosMora* (integer): Tipo de Juros de Mora - 1 Valor por dia - 2 Taxa Mensal - 3 Isento
- dataJurosMora (string date): Deve ser maior que a data de vencimento do boleto e menor ou igual que data limite de pagamento.
- valorJurosMora (number double): Valor do Juros de Mora.
- rateioCredito (object):
- tipoOperacao* (integer int32): Identificador da Operação de Rateio de Crédito - 2 Alterar o Rateio de Crédito feito na Inclusão do Boleto - 3 Excluir o Rateio de Crédito.
- rateioCreditos* (array[RateioCredito]):
- pix (object):
- utilizarPix* (boolean): Indica se vai utilizar ou não o PIX.
- prorrogacaoVencimento (object):
- dataVencimento* (string date): Nova data de vencimento do boleto.
- prorrogacaoLimitePagamento (object):
- dataLimitePagamento* (string date): Nova data limite para pagamento do boleto.
- valorNominal (object):
- valor* (number double): Valor do boleto.
## BoletoBaixa
- numeroCliente* (integer int32): Número que identifica o contrato do beneficiário.
- codigoModalidade* (integer int32): Número que identifica a modalidade do boleto. - 1 - SIMPLES COM REGISTRO - 3 - CAUCIONADA - 4 - VINCULADA - 5 - CARNÊ DE PAGAMENTOS - 8 - COBRANÇA CONTA CAPITAL
- numeroContratoCobranca (integer int64): Indicar o id do contratoCobranca
## Status
- codigo (integer int32 enum 200|400|406): Método http aplicado à URL espeficida.
- mensagem (string): Mensagem de retorno.
## MensagensErro
- mensagens* (array[SicoobMensagem]): Array com todas as mensagem de erro encontradas.
## SicoobMensagem
- mensagem* (string): Mensagem de retorno que pode ser informativa ou de erro
- codigo* (string): Código padrão de erro


## Arquivo de movimentações (conteúdo do ZIP)
O arquivo será retornado na extensão ZIP e na Base64. UTF8
- Exemplo decodificado (atributos serão retornados conforme tipo de movimento)
```
[
{
"codigoTipoMovimento": [[integer]]
"siglaMovimento": [[string]],
"dataInicioMovimento": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataFimMovimento": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"numeroCliente": [[integer]],
"numeroContrato": [[integer]],
"modalidade": [[integer]],
"numeroTitulo": [[integer]],
"seuNumero": [[string]],
"dataVencimentoTitulo": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"valorTitulo": [[money]],
"codigoBarras": [[string]],
"dataMovimentoEntrada": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataEmissaoDocumento": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataLimitePagamento": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"numeroContaCorrente": [[integer]],
"valorTarifaMovimento": [[money]],
"dataMovimentoProrrogacao": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataVencimentoAnterior": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"qtdDiasVencido": [[integer]],
"valorAbatimento": [[money]],
"valorMultaAtual": [[money]],
"valorMoraAtual": [[money]],
"valorTituloAtualizado": [[money]],
"dataMovimentoLiquidacao": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataLiquidacao": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"dataPrevisaoCredito": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"numeroBancoRecebedor": [[integer]],
"numeroAgenciaRecebedora": [[integer]],
"idTipoOpFinanceira": [[integer]],
"tipoOpFinanceira": [[string]],
"valorDesconto": [[money]],
"valorMora": [[money]],
"valorLiquido": [[money]],
"qrCode": [[string]],
"tipoCarteiraOpCredito": [[string]],
"dataMovimentoOpCredito": [[yyyy-MM-ddTHH:mm:ss-03:00]],
"descricaoMovimentoOpCredito": [[string]]
}
]
```

---

# ENTRADA

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataMovimentoEntrada | Data de movimento da entrada do título
dataEmissaoDocumento | Data de emissão do título
dataLimitePagamento | Data limite para pagamento
numeroContaCorrente | Número da conta corrente
valorTarifaMovimento | Valor da tarifa
qrCode | QR code para pagamento com PIX
<br>
\* siglaMovimento: ENTR (ENTRADA)

---
# PRORROGACÕES

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataLimitePagamento | Data limite para pagamento
valorTarifaMovimento | Valor da tarifa
dataMovimentoProrrogacao | Data de movimento do processamento da prorrogação
dataVencimentoAnterior | Data de vencimento anterior
<br>
\* siglaMovimento: PROR (PRORROGACOES)

---
# A VENCER

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataMovimentoEntrada | Data de movimento da entrada do título
dataEmissaoDocumento | Data de emissão do título
dataLimitePagamento | Data limite para pagamento
numeroContaCorrente | Número da conta corrente
<br>
\* siglaMovimento: AVENC (A VENCER)

---
# VENCIDO

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataLimitePagamento | Data limite para pagamento
qtdDiasVencido | Quantidade de dias vencido
valorAbatimento | Valor do abatimento
valorMultaAtual | Valor da multa
valorMoraAtual | Valor da mora
valorTituloAtualizado | Valor atualizado do título
<br>
\* siglaMovimento: VENC (VENCIDO)

---
# LIQUIDAÇÕES

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataMovimentoLiquidacao | Data de movimento do processamento da liquidação
dataLiquidacao | Data de liquidação do título
dataPrevisaoCredito | Data de previsão para o crédito
numeroBancoRecebedor | Número do banco recebedor do pagamento
numeroAgenciaRecebedora | Número da agência recebedora do pagamento
numeroContaCorrente | Número da conta corrente
idTipoOpFinanceira*** | Identificador do tipo de operação
tipoOpFinanceira**** | Descrição do tipo de operação financeira
valorAbatimento | Valor do abatimento
valorDesconto | Valor de desconto
valorMora | Valor de mora
valorLiquido | Valor recebido
valorTarifaMovimento | Valor da tarifa
tipoCarteiraOpCredito** | Carteira em que a liquidação foi realizada
<br>
\* siglaMovimento: LIQUI (LIQUIDAÇÕES)
\** tipoCarteiraOpCredito: COBRANÇA, GARANTIA e DESCONTADO
\*** idTipoOpFinanceira: 2, 51, 74, 75, 57, 58, 68, 212, 213 e 215
\**** tipoOpFinanceira:
- 01 - Via Caixa (idTipoOpFinanceira: 2 e 51);
- 02 - Via Correspondente Bancário (idTipoOpFinanceira: 74 e 75);
- 03 - Via Cartório (idTipoOpFinanceira: 57);
- 04 - Via Compensação (idTipoOpFinanceira: 58);
- 05 - Via Agendamento (idTipoOpFinanceira: 68);
- 07 - Via Pix (idTipoOpFinanceira: 212);
- 08 - Via Poupança (idTipoOpFinanceira: 213);
- 09 - Via Intercredis (idTipoOpFinanceira: 215)
- 06 - Via Retaguarda;

---
# BAIXAS

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado)
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataMovimentoLiquidacao | Data de movimento do processamento da liquidação
dataLiquidacao | Data de liquidação do título
idTipoOpFinanceira** | Identificador do tipo de operação
tipoOpFinanceira*** | Descrição do tipo de operação financeira
valorTarifaMovimento | Valor da tarifa
<br>
\* siglaMovimento: BAIX (BAIXAS)
\** idTipoOpFinanceira: 11, 80, 82, 196
\*** tipoOpFinanceira:
- 01 - Por Decurso de Prazo (idTipoOpFinanceira: 11);
- 02 - A Pedido do Cedente (idTipoOpFinanceira: 82);
- 03 - Para Acerto (idTipoOpFinanceira: 80);
- 04 - Por Protesto (idTipoOpFinanceira: 196);
- 06 - Via Retaguarda.

---
# VINCULADOS OPERAÇÕES CRÉDITO

Campo | Descrição
--- | ---
siglaMovimento* | Sigla do tipo de movimento solicitado
dataInicioMovimento | Data de início do movimento
dataFimMovimento | Data final do movimento
numeroCliente | Identificador do cliente
numeroContrato | Identificador do contrato
modalidade | Tipo de modalidade
numeroTitulo | Número do título
seuNumero | Descrição do seu número
dataVencimentoTitulo | Data de vencimento do título
valorTitulo | Valor do título
codigoBarras | Código de barras
dataEmissaoDocumento | Data de emissão do título
dataLimitePagamento | Data limite para pagamento
numeroContaCorrente | Número da conta corrente
valorTarifaMovimento | Valor da tarifa
qrCode | QR code para pagamento com PIX
tipoCarteiraOpCredito** | Carteira da operação de crédito
dataMovimentoOpCredito | Data do movimento referente ao processo da operação de crédito
descricaoMovimentoOpCredito*** | Descrição do movimento de operação de crédito
<br>
\* siglaMovimento: OCRED (VINCULADO OPERAÇÕES DE CREDITO)
\** tipoCarteiraOpCredito: COBRANÇA, GARANTIA e DESCONTADO
\*** descricaoMovimentoOpCredito: BLOQUEIO e DESBLOQUEIO

BODY: [{"type":"object","required":["numeroCliente","tipoMovimento","dataInicial","dataFinal"],"properties":{"numeroCliente":{"type":"integer","format":"int32","description":"Número que identifica o contrato do beneficiário no Sisbr.","example":25546454},"tipoMovimento":{"type":"integer","format":"int32","description":"Informe o tipo do movimento.\n 1 - Entrada\n 2 - Prorrogação\n 3 - A Vencer\n 4 - Vencido\n 5 - Liquidação\n 6 - Baixa\n 7 - Vinculado Operações Crédito","example":1},"dataInicial":{"type":"string","format":"date","description":"Data inicial do movimento.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"},"dataFinal":{"type":"string","format":"date","description":"Data final do movimento.\nFormato: yyyy-MM-dd\n","example":"2018-09-20"}}}]

