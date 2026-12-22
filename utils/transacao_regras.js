/*
 * Cadastro de transações (Cadastros > Transações; controllers/geral/transacoes.js): catálogo dos campos que o SAX Web
 * grava e as regras por tipo do desktop (VENDAS/CADTRANSACOES.pas: TipoTransacao, os OnChange dos combos e as
 * conferências do btnGravarClick), numa função única. O front (public/dist/js/general/transactions/form/regras.js)
 * espelha as mesmas regras só para habilitar/desabilitar e preencher a tela; quem decide é esta.
 *
 * Trabalha com o registro no formato do banco (colunas em maiúsculas, como em SELECT * FROM transacoes). O corpo da
 * requisição usa as mesmas colunas em minúsculas (ex.: { produtos: 'S', tipos_prod: 'SSSNNNNNNNNN', cfop01: 12 }).
 *
 *   const { registro, problemas } = regras.montar(anterior, corpo, contexto)
 *     anterior: linha atual (alteração), da transação modelo (cópia) ou regras.novo() (em branco)
 *     contexto: { regime: 'N'|'S'|'SE', faturarAutomatico: 'S'|'N' (parâmetro do sistema), editora: bool,
 *       notaDebito / notaCredito: tipos que a coluna da base aceita (lista; true = todos; false = base sem a coluna) }
 *   registro: a linha completa já com as regras aplicadas (só colunas do catálogo mudam)
 *   problemas: lista de textos para a resposta 422 (valores inválidos e regras do desktop)
 *
 * Os vínculos (séries, CFOPs, plano de contas...) são conferidos no banco pelo controller (vinculosAlterados()).
 * Campos que o desktop só mostra (relatórios .fr3, impressora, foco do leitor, venda rápida, tratamento de desconto)
 * estão em SO_LEITURA e nunca são gravados pelo SAX Web. Cortesia/garantia e colunas obsoletas não aparecem e não
 * são gravadas (ficam como estão).
 */

const notas = require('./notas_debito_credito');

const SN = { S: 'Sim', N: 'Não' };
// Notas de débito e de crédito (transacoes.TIPO_NOTA_DEBITO / TIPO_NOTA_CREDITO, os tipos do desktop): '' = nota comum (NULL no banco)
const TIPO_NOTA_DEBITO = { '': 'Não é nota de débito', ...notas.descricoes(notas.TIPOS_NOTA_DEBITO) };
const TIPO_NOTA_CREDITO = { '': 'Não é nota de crédito', ...notas.descricoes(notas.TIPOS_NOTA_CREDITO) };
const TIPOS = { L: 'Complemento', C: 'Compra/Aquisição', H: 'Conhecimento de transporte/MDF-e', D: 'Devolução', O: 'Outras entradas/saídas', T: 'Transferência', V: 'Venda/Prestação de serviços', P: 'Permuta' };
// Tipos de produto na ordem das posições de TIPOS_PROD e MOV_ESTOQUE (lista cbxlistTiposProd do desktop)
const TIPOS_PRODUTO = ['Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para construção/reforma', 'Material para escritório', 'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação', 'Mão de obra', 'Máquina/ferramenta'];
const CST_COMPLEMENTO = {
	101: '101 - Tributada com permissão de crédito', 102: '102 - Tributada sem permissão de crédito', 103: '103 - Isenção do ICMS para faixa de receita bruta',
	201: '201 - Tributada com permissão de crédito e com ICMS ST', 202: '202 - Tributada sem permissão de crédito e com ICMS ST', 203: '203 - Isenção para faixa de receita bruta e com ICMS ST',
	300: '300 - Imune', 400: '400 - Não tributada', 500: '500 - ICMS cobrado anteriormente por ST ou por antecipação', 900: '900 - Outros',
	'00': '00 - Tributada integralmente', 10: '10 - Tributada e com cobrança do ICMS por substituição tributária', 20: '20 - Com redução de base de cálculo',
	30: '30 - Isenta ou não tributada e com ICMS por substituição tributária', 40: '40 - Isenta', 41: '41 - Não tributada', 50: '50 - Suspensão', 51: '51 - Diferimento',
	60: '60 - ICMS cobrado anteriormente por substituição tributária', 70: '70 - Com redução de base de cálculo e ICMS por substituição tributária', 90: '90 - Outros',
};
const ORDEM_CST = ['101', '102', '103', '201', '202', '203', '300', '400', '500', '900', '00', '10', '20', '30', '40', '41', '50', '51', '60', '70', '90'];

const SECOES = [
	{ id: 'configuracao', titulo: 'Configuração', resumo: 'uso na nota, referências, NF-e e B.I.' },
	{ id: 'cfops', titulo: 'CFOPs e séries', resumo: 'regras de CFOP e séries da nota' },
	{ id: 'financeiro', titulo: 'Financeiro', resumo: 'parcelas, crédito/débito, plano de contas e projeto' },
	{ id: 'tributos', titulo: 'Tributos', resumo: 'cálculo, crédito, ISS, XML de entrada e SPED' },
	{ id: 'estoque', titulo: 'Estoque', resumo: 'tipos de produto, verificação, setor e sucata' },
	{ id: 'custos', titulo: 'Custos', resumo: 'último custo e recálculo do custo médio (compras)' },
	{ id: 'comissao', titulo: 'Comissão', resumo: 'comissão e indicação' },
	{ id: 'integracao', titulo: 'Integração', resumo: 'integração de contratos e pedidos, Mercos e BonifiQ' },
	{ id: 'decimal', titulo: 'Formato decimal (produtos)', resumo: 'casas decimais de valor e quantidade' },
	{ id: 'adicionais', titulo: 'Adicionais', resumo: 'tabela de preços e custo nos referenciados' },
	{ id: 'transferencia', titulo: 'Transferência e permuta', resumo: 'faturamento de entrada na empresa destino e permuta' },
];

const sn = (coluna, secao, rotulo, ajuda, padrao = 'N', extra = {}) => ({ coluna, secao, rotulo, ajuda, tipo: 'sn', padrao, ...extra });
const lista = (coluna, secao, rotulo, ajuda, valores, padrao, extra = {}) => ({ coluna, secao, rotulo, ajuda, tipo: 'lista', valores, padrao, ...extra });
const vinculo = (coluna, secao, rotulo, ajuda, busca, extra = {}) => ({ coluna, secao, rotulo, ajuda, tipo: 'vinculo', busca, padrao: 0, ...extra });

/*
 * Campos gravados pelo SAX Web (identificação e todas as abas do desktop). `padrao` = valor da transação nova em
 * branco (o que o desktop põe ao clicar em Novo, antes das regras do tipo Venda). `editora`: só aparece e só é
 * gravado com o módulo Editora contratado (ModuloBool('editora') no desktop). `notaDebito`: só aparece e só é gravado
 * quando a base tem a coluna transacoes.TIPO_NOTA_DEBITO (scripts_banco/script_nota_debito_antecipado.sql ou
 * script_notas_debito_credito_reforma.sql). `notaCredito`: o mesmo para TIPO_NOTA_CREDITO.
 */
const CAMPOS = [
	// Identificação (card fixo da tela)
	{ coluna: 'NOME', secao: 'identificacao', rotulo: 'Nome', tipo: 'texto', tamanho: 50, padrao: '' },
	{ coluna: 'NATUREZA', secao: 'identificacao', rotulo: 'Natureza da operação', tipo: 'texto', tamanho: 100, padrao: '' },
	lista('TIPO', 'identificacao', 'Tipo', '', TIPOS, 'V'),
	lista('ENT_SAI', 'identificacao', 'Entrada/Saída', '', { E: 'Entrada', S: 'Saída' }, 'S'),
	lista('CLI_FOR', 'identificacao', 'Cliente/Fornecedor', '', { C: 'Cliente', F: 'Fornecedor' }, 'C'),
	sn('ATIVA', 'identificacao', 'Ativa', '', 'S'),

	// Configuração
	sn('PRODUTOS', 'configuracao', 'Aceita produtos', 'A nota desta transação pode ter produtos.', 'S'),
	sn('SERVICOS', 'configuracao', 'Aceita serviços', 'A nota desta transação pode ter serviços.', 'S'),
	sn('REFERENCIAR', 'configuracao', 'Referenciar faturamento', 'Exige informar a nota de origem (referenciada) ao faturar. Com "Sim", os tributos são sempre calculados e não há comissão.'),
	sn('CONSIDERAR_ORIGEM', 'configuracao', 'Considerar os dados da nota de origem', 'Usa a transação da nota de origem ao referenciar. Só com "Referenciar faturamento".'),
	sn('TRANSF_IMPOSTOS', 'configuracao', 'Transferência de impostos', 'Nota de transferência de impostos (só nos tipos Complemento, Outras e Transferência).'),
	sn('REFERENCIAR_DEVOLUCAO', 'configuracao', 'Referenciar devolução', 'Permite referenciar uma devolução no faturamento (só no tipo Venda).'),
	sn('REFERENCIAR_NFCE', 'configuracao', 'Referenciar NFC-e', 'Permite referenciar cupom NFC-e. Só com "Referenciar faturamento".'),
	sn('CONTROLA_LOCACAO_SERIE', 'configuracao', 'Controla locação por número de série', 'Controla a saída e o retorno dos produtos de locação pelo número de série.'),
	sn('INSERIR_PRODUTOS_INATIVOS', 'configuracao', 'Permitir inserir produtos inativos', 'Deixa lançar produtos inativos na nota. Só com "Aceita produtos".'),
	sn('ALTERAR_VALOR_PRODUTO_DEVOLUCAO', 'configuracao', 'Alterar o valor do produto na devolução', 'Permite mudar o valor dos produtos da nota referenciada. Só com "Referenciar faturamento".'),
	sn('DIGITAR_CHAVE_NF', 'configuracao', 'Permitir digitar a chave de acesso', 'Permite digitar a chave de acesso da NF-e no faturamento.'),
	sn('PERMITI_TROCA_CPF', 'configuracao', 'Permitir trocar o CPF', 'Permite informar outro CPF/CNPJ na nota (ex.: CPF na nota do consumidor).'),
	lista('TIPO_NOTA_DEBITO', 'configuracao', 'Nota de débito', 'Tipo da NF-e de débito (finalidade 6) da Reforma Tributária emitida por esta transação. Só em transação de saída que não seja nota de ajuste. Só o tipo 04 (multa e juros) leva pagamento e cobrança na nota. O tipo 06 (pagamento antecipado) é o das antecipações de clientes (Venda e Faturamento > Faturamento > Notas de débito de antecipações): só em saída para cliente, não movimenta estoque nem financeiro, não gera comissão e fica com "Calcular tributos" ligado (sai sem ICMS e PIS/COFINS, com o IBS/CBS da regra fiscal).', TIPO_NOTA_DEBITO, null, { notaDebito: true, nulo: true }),
	lista('TIPO_NOTA_CREDITO', 'configuracao', 'Nota de crédito', 'Tipo da NF-e de crédito (finalidade 5) da Reforma Tributária emitida por esta transação. Só em transação de entrada que não seja nota de ajuste nem nota de débito. A nota sai sem pagamento e sem cobrança.', TIPO_NOTA_CREDITO, null, { notaCredito: true, nulo: true }),
	lista('UNIDADE_MEDIDA_IMPORTACAO', 'configuracao', 'Unidade de medida na importação do XML', 'Qual unidade do XML do fornecedor é usada ao importar a nota.', { 0: 'Unidade comercial', 1: 'Unidade tributária' }, '0'),
	sn('PERMITIR_DESCONTO_DEVOLUCAO', 'configuracao', 'Permitir desconto da devolução no faturamento', 'Permite abater o valor de uma devolução no faturamento.'),
	sn('LEVAR_OBS_XML', 'configuracao', 'Levar a observação do faturamento para o XML', 'Imprime a observação do faturamento no XML da nota.'),
	lista('TIPO_PESSOA', 'configuracao', 'Tipo de pessoa', 'Restringe a transação a clientes/fornecedores pessoa física ou jurídica.', { INDIFERENTE: 'Indiferente', FISICA: 'Pessoa física', JURIDICA: 'Pessoa jurídica' }, 'INDIFERENTE'),
	sn('NOTA_DE_AJUSTE', 'configuracao', 'Nota de ajuste', 'Nota de ajuste (finalidade de ajuste na NF-e).'),
	sn('NOTA_DE_AJUSTE_ZERADA', 'configuracao', 'Zerar os valores da nota de ajuste', 'Na nota de ajuste, grava os valores zerados.'),
	sn('TRANSMITE_SEFAZ_AUTOMATICAMENTE', 'configuracao', 'Transmitir ao SEFAZ automaticamente', 'Ao faturar, transmite a nota sem esperar o usuário.'),
	sn('NOTA_PRODUTOR_RURAL', 'configuracao', 'Exigir nota de produtor rural', 'Exige a nota do produtor rural na entrada (só no tipo Compra).'),
	sn('AUTORIZACAO_POSTAGEM_AO_FATURAR', 'configuracao', 'Gerar autorização de postagem ao faturar', 'Gera a autorização de postagem nos Correios ao faturar.'),
	sn('GERAR_CTE', 'configuracao', 'Gerar CT-e', 'Gera o conhecimento de transporte eletrônico (só no tipo Venda).'),
	sn('REFERENCIAR_FATURA_REFERENCIADO', 'configuracao', 'Referenciar os faturamentos referenciados', 'Ao referenciar, leva também as notas que a nota de origem referenciava.', 'S'),
	sn('RECALCULA_TRIBUTOS_REFERENCIADO', 'configuracao', 'Recalcular os tributos dos faturamentos referenciados', 'Recalcula os impostos em vez de copiar os da nota de origem.'),
	sn('GERAR_BI', 'configuracao', 'Gerar dados para o B.I.', 'As notas desta transação entram nos painéis e no CRM e BI como venda.'),
	sn('SOMAR_FRETE_DEVOLUCAO', 'configuracao', 'Somar fretes na devolução', 'Soma o frete da nota de origem na devolução.'),
	sn('FATURAR_ENGENHARIA_PRODUTO', 'configuracao', 'Faturar a engenharia dos produtos', 'Fatura os itens da engenharia (composição) em vez do produto.'),
	sn('IMPORTAR_XML_NFE', 'configuracao', 'Importar XML da NF-e', 'Permite importar o XML da nota do fornecedor (só no tipo Compra).'),
	sn('FULFILLMENT', 'configuracao', 'Fulfillment', 'Transação usada nas notas de fulfillment (estoque no marketplace).'),
	sn('FATURAR_AUTOMATICO', 'configuracao', 'Faturar automático', 'O MaestriaTech desktop fatura sozinho os pedidos aprovados desta transação. Só nos tipos Complemento e Venda; exige a série 1 com numeração automática e o plano de contas, e usa só a série 1. Com o parâmetro do sistema "Faturamento automático de pedidos" ligado, fica sempre marcado nesses tipos.'),
	lista('FATPRODUTOS', 'configuracao', 'Faturamento de produtos', 'Quais produtos (origem) esta transação fatura.', { TODOS: 'Todos', CONVENCIONAL: 'Convencional', ASSINATURA: 'Assinatura', CORTESIA: 'Cortesia', GARANTIA: 'Garantia' }, 'TODOS', { editora: true }),
	sn('REENVIO_PRODUTO_EDICOES', 'configuracao', 'Reenvio de produtos/edições', 'Nota de reenvio de edições: com "Sim" não movimenta o financeiro.', 'N', { editora: true }),
	sn('FATURAR_SERVICO_VALOR_RECEBIMENTO', 'configuracao', 'Faturar serviços pelo valor do recebimento', 'Fatura os serviços pelo valor recebido (editora).', 'S', { editora: true }),
	sn('FATURAR_PRODUTO_VALOR_RECEBIMENTO', 'configuracao', 'Faturar produtos pelo valor do recebimento', 'Fatura os produtos pelo valor recebido (editora).', 'S', { editora: true }),

	// Financeiro
	sn('GERA_FINANCEIRO', 'financeiro', 'Movimentar o financeiro', 'Gera recebimentos ou pagamentos (parcelas) ao faturar.', 'S'),
	lista('TOTAL_NF', 'financeiro', 'No valor das parcelas, considerar', 'Quais itens entram no valor das parcelas. Só com "Movimentar o financeiro".', { A: 'Produtos e serviços', P: 'Apenas produtos', S: 'Apenas serviços' }, 'A'),
	lista('GERA_CREDITO', 'financeiro', 'Crédito/débito', 'Gera crédito ou débito para o cliente/fornecedor ao faturar.', { NAO_GERAR: 'Não gerar', CREDITO: 'Crédito', DEBITO: 'Débito', CONTA_RECEBER: 'Conta a receber', CONTA_PAGAR: 'Conta a pagar' }, 'NAO_GERAR'),
	lista('CARAC_CREDITO', 'financeiro', 'Característica do crédito', 'Normal ou especial. Só quando a transação gera crédito.', { N: 'Normal', E: 'Especial' }, 'N'),
	sn('PERGUNTAR_BAIXA_RECEBER_FATURAR', 'financeiro', 'Ao faturar, perguntar se deseja baixar os recebimentos', 'Pergunta se as parcelas já devem ser baixadas ao faturar.', 'S'),
	sn('BRINDE_CONTA_CORRENTE_VENDEDOR', 'financeiro', 'Brinde para a conta corrente do vendedor', 'Lança o valor como brinde na conta corrente do vendedor.'),
	sn('IMPRIMIR_SERVICO_MENSAL_BOLETO', 'financeiro', 'Imprimir o serviço mensal no boleto', 'Mostra no boleto os serviços mensais da nota.'),
	sn('ATUALIZAR_VENCIMENTO_PARCELAS', 'financeiro', 'Atualizar o vencimento das parcelas (faturamento rápido)', 'Recalcula os vencimentos a partir da data do faturamento rápido.'),
	vinculo('CENTRO_CUSTO', 'financeiro', 'Plano de contas', 'Conta do plano financeiro dos títulos gerados. Obrigatório com "Faturar automático".', 'plano'),
	vinculo('DEPART', 'financeiro', 'Centro de custo', 'Centro de custo dos títulos gerados.', 'centro_custo'),
	vinculo('PROJETO_ID', 'financeiro', 'Projeto', 'Projeto dos títulos gerados.', 'projeto', { nulo: true, padrao: null }),
	vinculo('ATIVIDADE_ID', 'financeiro', 'Atividade do projeto', 'Atividade do projeto escolhido.', 'atividade', { nulo: true, padrao: null }),

	// Comissão
	sn('COMISSAO', 'comissao', 'Gerar comissão', 'Gera comissão para o vendedor. Não vale com "Referenciar faturamento" nem em transações de fornecedor.', 'S'),
	sn('EXIGIR_INDIC', 'comissao', 'Exigir indicação', 'Exige ao menos uma indicação no faturamento. Só com "Gerar comissão".'),
	sn('COMIS_REPASSE_PROD', 'comissao', 'Comissão dos produtos de repasse direto', 'Gera comissão para os produtos de origem repasse direto.'),
	sn('COMIS_REPASSE_SERV', 'comissao', 'Comissão dos serviços de repasse direto', 'Gera comissão para os serviços de origem repasse direto.'),
	sn('COMISSAO_DIREITOSAUTORAIS', 'comissao', 'Gerar comissão sobre direitos autorais', 'Comissão de direitos autorais (editora).', 'N', { editora: true }),

	// Formato decimal
	lista('DECIMAL_PROD_UNIT', 'decimal', 'Valor unitário', 'Casas decimais do valor unitário dos produtos nesta transação.', { 1: 'Parâmetro da empresa', 2: '9.999.999,00', 3: '9.999.999,000', 4: '9.999.999,0000', 5: '9.999.999,00000', 6: '9.999.999,000000', 7: '9.999.999,0000000' }, '1'),
	lista('DECIMAL_PROD_QTDE', 'decimal', 'Quantidade', 'Casas decimais da quantidade dos produtos nesta transação.', { '-1': 'Parâmetro da empresa', 0: '9.999.999', 1: '9.999.999,0', 2: '9.999.999,00', 3: '9.999.999,000', 4: '9.999.999,0000', 5: '9.999.999,00000', 6: '9.999.999,000000', 7: '9.999.999,0000000' }, '-1'),

	// Integração
	lista('INTEGRACAO', 'integracao', 'Integração de contrato/pedido', 'Se o faturamento precisa vir de um contrato ou pedido.', { O: 'Obrigatória', P: 'Opcional', S: 'Sem integração' }, 'O'),
	sn('EXCLUIR_PEDIDO', 'integracao', 'Excluir o pedido após a integração', 'Apaga o pedido depois de integrado ao faturamento.'),
	lista('SITUACAO_PEDIDO', 'integracao', 'Ao integrar um contrato/pedido', 'O que fazer com a situação do pedido integrado. Só quando o pedido não é excluído.', { A: 'Atualizar automaticamente a situação', N: 'Não atualizar a situação', P: 'Perguntar o que fazer' }, 'P'),
	sn('DISTRIBUICAO', 'integracao', 'Distribuição de quantidade/valor', 'Distribui quantidade e valor ao integrar.'),
	sn('INTEGRA_FATURAMENTO_MERCOS', 'integracao', 'Integrar o faturamento com o Mercos', 'Envia as notas desta transação ao Mercos.', 'S'),
	sn('INTEGRA_FATURAMENTO_BONIFIQ', 'integracao', 'Integrar o faturamento com o BonifiQ', 'Envia as notas desta transação ao BonifiQ.'),

	// Custos (só no tipo Compra, como o desktop)
	sn('ALT_ULT_CUSTO', 'custos', 'Atualizar o último custo do produto', 'Grava o custo da nota como último custo. Só no tipo Compra.'),
	lista('CUSTO', 'custos', 'Recálculo do custo médio', 'Como a nota afeta o custo médio (e o preço ou o lucro conforme a tabela). Só no tipo Compra.', { N: '(Não influenciar recálculos)', E: 'Automático (com encargos)', A: 'Automático (sem encargos)', I: 'Automático (apenas com adições)', M: 'Manual (com bloqueio do produto)', L: 'Manual (sem bloqueio do produto)', P: 'Personalizado' }, 'N'),
	lista('ATUAL_CUSTO', 'custos', 'Atualizar o custo médio do produto com', 'Só no recálculo automático ou personalizado.', { A: 'Custo de aquisição', M: 'Média: aquisição e saldo atual' }, 'M'),
	lista('BLOQ_PROD', 'custos', 'Bloquear o produto para recálculo quando', 'Só no recálculo manual com bloqueio ou personalizado ("Nunca" só no personalizado).', { M: 'Novo custo maior que o atual', S: 'Sempre', N: 'Nunca' }, 'N'),
	sn('PERGUNTAR_ATUALIZAR_CUSTO_MEDIO', 'custos', 'Perguntar ao atualizar o custo médio', 'Pergunta antes de atualizar o custo médio na entrada.', 'S'),
	sn('CUSTO_SUBTRAIR_COFINS', 'custos', '(-) COFINS', 'Itens considerados no cálculo do custo médio: livres só no recálculo personalizado.', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SUBTRAIR_PIS', 'custos', '(-) PIS', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SUBTRAIR_ICMS', 'custos', '(-) ICMS', 'Só para empresa do regime normal.', 'S', { grupo: 'itens_custo', regime: 'N' }),
	sn('CUSTO_SOMAR_ICMS_RECOLHIDO', 'custos', '(+) ICMS recolhido', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_ICMS_ST', 'custos', '(+) ICMS ST', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_IPI', 'custos', '(+) IPI', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_OUTRAS_DESPESAS', 'custos', '(+) Outras despesas', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_FRETE', 'custos', '(+) Frete', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_SEGURO', 'custos', '(+) Seguro', '', 'S', { grupo: 'itens_custo' }),
	sn('CUSTO_SOMAR_DIFAL', 'custos', '(+) DIFAL', 'Só para empresa do Simples Nacional.', 'S', { grupo: 'itens_custo', regime: 'S' }),

	// CFOPs e séries
	...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => vinculo(`CFOP0${n}`, 'cfops', `Regra de CFOP ${n}`, n === 1 ? 'Regras de CFOP (cadastro de regras de CFOP) da mesma entrada/saída da transação; a nota usa a primeira que se aplicar.' : '', 'cfop')),
	...[1, 2, 3, 4, 5].map((n) => vinculo(`SERIE${n}`, 'cfops', `Série ${n}`, n === 1 ? 'Obrigatória. Séries da empresa da transação.' : '', 'serie', n === 1 ? { obrigatorio: true } : {})),

	// Tributos
	sn('TRIBUT', 'tributos', 'Calcular tributos', 'Calcula os impostos na nota. Fica "Sim" com "Referenciar faturamento" e no tipo Complemento.', 'S'),
	sn('CREDITAR_TRIBUTO', 'tributos', 'Creditar tributos', 'Credita os impostos da nota. Só com "Calcular tributos".', 'S'),
	vinculo('CLASS_FISCAL', 'tributos', 'Classificação fiscal', 'NCM usado na transação.', 'class_fiscal'),
	sn('MANIPULAR_OUTRAS_DESPESAS_ICMS', 'tributos', 'Manipular outras despesas/ICMS', 'Permite ajustar outras despesas e ICMS na nota.'),
	sn('VALIDAR_REGRAS_IPI_XML_ENTRADA', 'tributos', 'Validar as regras de IPI na importação do XML (entrada)', ''),
	sn('VALIDAR_REGRAS_ICMS_XML_ENTRADA', 'tributos', 'Validar as regras de ICMS na importação do XML (entrada)', ''),
	sn('VALIDA_REGRA_PIS_COFINS_XML_ENT', 'tributos', 'Validar as regras de PIS e COFINS na importação do XML (entrada)', ''),
	sn('VALIDAR_REGRAS_CFOP_XML_ENTRADA', 'tributos', 'Validar as regras de CFOP na importação do XML (entrada)', ''),
	sn('SOMAR_IPI_BASE_ICMS_DEVOLUCAO', 'tributos', 'Somar o IPI na base do ICMS (devolução)', '', 'S'),
	lista('EXIG_ISS', 'tributos', 'Exigibilidade do ISS', 'Nota de serviços. Sem "Calcular tributos" fica "Não incidência".', { EX: 'Exigível', NI: 'Não incidência', IS: 'Isenção', EP: 'Exportação', IM: 'Imunidade', SJ: 'Exigibilidade suspensa por decisão judicial', SA: 'Exigibilidade suspensa por processo administrativo' }, 'EX'),
	sn('INFORMAR_NATU_BASE_CREDITO_SPED', 'tributos', 'Informar a natureza da base de cálculo do crédito (SPED)', ''),
	lista('NATUREZA_BASE_CREDITO_SPED', 'tributos', 'Natureza da base de cálculo do crédito (SPED)', 'Usada no SPED quando a opção acima está marcada.', { '03': '03 - Aquisição de serviços utilizados como insumo', '05': '05 - Aluguéis de prédios', '06': '06 - Aluguéis de máquinas e equipamentos', '07': '07 - Armazenagem de mercadoria e frete na operação de venda', 13: '13 - Outras operações com direito a crédito', 14: '14 - Atividade de transporte de cargas (subcontratação)', 15: '15 - Atividade imobiliária (custo incorrido de unidade imobiliária)' }, '13'),
	lista('CST_ICMS_ST_NOTA_COMPLEMENTO', 'tributos', 'CST do ICMS ST (nota complementar)', 'Só no tipo Complemento.', CST_COMPLEMENTO, '101', { ordem: ORDEM_CST }),
	lista('CALCULO_GUIA_GNRE', 'tributos', 'Calcular a guia GNRE', 'Qual imposto entra na guia GNRE gerada no faturamento.', { NENHUM: 'Nenhum', ICMS: 'ICMS', DIFAL: 'DIFAL', ICMS_FCP: 'ICMS + FCP' }, 'ICMS'),

	// Estoque
	lista('ESTOQUE', 'estoque', 'Verificação de estoque', 'Qual estoque é conferido ao lançar produtos. Só em transação de saída com produtos.', { S: '(Conforme a série)', I: 'Estoque inventariado', R: 'Estoque real' }, 'S'),
	{ coluna: 'TIPOS_PROD', secao: 'estoque', rotulo: 'Tipos de produto aceitos', ajuda: 'Com "Aceita produtos", marque ao menos um tipo.', tipo: 'mapa', padrao: 'S'.repeat(12) },
	{ coluna: 'MOV_ESTOQUE', secao: 'estoque', rotulo: 'Tipos de produto que movimentam o estoque', ajuda: 'Só entre os tipos aceitos.', tipo: 'mapa', padrao: 'S'.repeat(12) },
	lista('MOV_SALDO', 'estoque', 'Saldo/R.M.A. do cliente/fornecedor (produtos)', 'Movimenta o saldo de produtos (R.M.A.) do cliente/fornecedor.', { N: '(Sem movimentação)', E: 'Entrar', S: 'Sair' }, 'N'),
	sn('VERIF_SEPAR_PROD', 'estoque', 'Verificar a separação do produto', 'Confere a separação dos produtos antes de faturar.', 'S'),
	vinculo('SETOR', 'estoque', 'Setor', 'Setor de estoque da transação; sem setor, vale o setor escolhido no pedido.', 'setor'),
	sn('EXPEDICAO', 'estoque', 'Aceita em expedições', 'As notas desta transação podem entrar nas expedições.'),
	sn('CUSTO_REPASSE_PROD', 'estoque', 'Produtos de repasse direto influenciam no custo', ''),
	sn('MOV_ESTOQUE_REPASSE_PROD', 'estoque', 'Produtos de repasse direto movimentam o estoque', ''),
	sn('CUSTO_REPASSE_SERV', 'estoque', 'Serviços de repasse direto influenciam no custo', ''),
	lista('CONTROLE_SUCATA', 'estoque', 'Controle de sucata', 'Gera crédito ou débito de sucata para o cliente/fornecedor.', { NAO_GERAR: 'Não gerar', CREDITO: 'Gerar crédito', DEBITO: 'Gerar débito' }, 'NAO_GERAR'),
	sn('MOVIMENTAR_PRODUTO_ORIGEM', 'estoque', 'Movimentar o produto de origem/derivado', 'Movimenta o produto de origem do derivado.'),
	sn('MOVIMENT_ESTOQUE_PRODUTO_ORIGEM', 'estoque', 'Movimentar o estoque de origem/derivado', 'Só com a opção acima.'),
	sn('GERAR_LOTE_MONTAGEM', 'estoque', 'Gerar lote de montagem', 'Gera o lote de montagem ao faturar (só em transação de saída).'),

	// Adicionais
	vinculo('TAB_PRECOS', 'adicionais', 'Tabela de preços', 'Tabela de preços usada na nota. Só em transação de saída com produtos.', 'tab_precos'),
	sn('CUSTO_MEDIO_PRODUTO_REFERENCIAR', 'adicionais', 'Usar o custo médio do produto nos faturamentos referenciados (retorno simbólico)', ''),

	// Transferência e permuta
	vinculo('FILIAL_DESTINO', 'transferencia', 'Empresa destino', 'Empresa que recebe o faturamento de entrada.', 'empresa'),
	vinculo('TRANS_DESTINO', 'transferencia', 'Transação de entrada', 'Transação da empresa destino (transferência de entrada ou venda de saída).', 'transacao_destino'),
	vinculo('FORNEC_ORIGEM', 'transferencia', 'Fornecedor (empresa origem)', 'Fornecedor que representa a empresa origem na entrada.', 'fornecedor'),
	vinculo('TRANS_PERMUTA', 'transferencia', 'Transação de venda (permuta)', 'Obrigatória no tipo Permuta: transação de venda da mesma empresa.', 'transacao_venda'),
	sn('ENTRADA_PERMUTA_OBRIGATORIO', 'transferencia', 'Lançamento obrigatório de produtos na entrada da permuta', ''),
	sn('TOTAL_ENTRADA_DESCONTO_PERMUTA', 'transferencia', 'Totalizar as entradas como desconto nas saídas', ''),
];

/* Só consulta no SAX Web (decisões 7, 8, 9 e 11): mostrados com o valor e a nota "configurado no SAX desktop". */
const SO_LEITURA = [
	lista('TERM_CAIXA', 'configuracao', 'Venda rápida', 'Configurado no MaestriaTech desktop.', SN, 'N'),
	lista('UTILIZA_VENDA_AMBULANTE', 'adicionais', 'Utiliza venda ambulante', 'Configurado no MaestriaTech desktop.', SN, 'N'),
	lista('FOCO', 'adicionais', 'Foco do leitor de código de barras', 'Configurado no MaestriaTech desktop.', { 0: 'Campo a campo', 1: 'Produto e preço unitário', 2: 'Produto e quantidade', 3: 'Apenas o produto', 4: 'Produto e total (terminal de caixa)' }, '0'),
	lista('IMPRIMIR_NF_AUTOMATICAMENTE', 'configuracao', 'Imprimir o faturamento automaticamente', 'Configurado no MaestriaTech desktop.', SN, 'N'),
	{ coluna: 'IMPRESSORA_PADRAO_AUTOMATICO', secao: 'configuracao', rotulo: 'Impressora padrão', ajuda: 'Configurado no MaestriaTech desktop.', tipo: 'texto' },
	lista('IMPRESSORA_EXTERNA', 'configuracao', 'Impressora externa', 'Configurado no MaestriaTech desktop.', SN, 'N'),
	lista('ENVIAR_COBRANCA_EMAIL_FATURAR', 'financeiro', 'Ao faturar, enviar cobranças por e-mail', 'Configurado no MaestriaTech desktop.', { ENVIAR_AUTOMATICAMENTE: 'Enviar automaticamente', PERGUNTAR_USUARIO: 'Perguntar ao usuário', NAO_ENVIAR_AUTOMATICAMENTE: 'Não enviar automaticamente' }, 'NAO_ENVIAR_AUTOMATICAMENTE'),
	{ coluna: 'ID_RELATORIO_COBRANCA', secao: 'financeiro', rotulo: 'Relatório de cobrança (e-mail)', ajuda: 'Configurado no MaestriaTech desktop.', tipo: 'numero' },
	lista('ENVIAR_COBRANCA_WHATSAPP_FATURA', 'financeiro', 'Ao faturar, enviar cobranças por WhatsApp', 'Configurado no MaestriaTech desktop.', { ENVIAR_AUTOMATICAMENTE: 'Enviar automaticamente', PERGUNTAR_USUARIO: 'Perguntar ao usuário', NAO_ENVIAR_AUTOMATICAMENTE: 'Não enviar automaticamente' }, 'NAO_ENVIAR_AUTOMATICAMENTE'),
	{ coluna: 'RELATORIO_COBRANCA_WHATSAPP_ID', secao: 'financeiro', rotulo: 'Relatório de cobrança (WhatsApp)', ajuda: 'Configurado no MaestriaTech desktop.', tipo: 'numero' },
	{ coluna: 'RELATORIO_ID_PENDENCIAS_CLIENTE', secao: 'financeiro', rotulo: 'Relatório de pendências do cliente após o faturamento', ajuda: 'Configurado no MaestriaTech desktop.', tipo: 'numero' },
	{ coluna: 'ID_RELATORIO_COMPROVANTE', secao: 'financeiro', rotulo: 'Relatório comprovante após o faturamento', ajuda: 'Configurado no MaestriaTech desktop.', tipo: 'numero' },
	lista('TRAT_DESCONTO_PRODUTOS', 'integracao', 'Tratamento de desconto dos produtos', 'Configurado no MaestriaTech desktop.', { D: 'Destacado separadamente', S: 'Subtraído do valor líquido' }, 'D'),
];

const POR_COLUNA = Object.fromEntries(CAMPOS.map((c) => [c.coluna, c]));
const ITENS_CUSTO = CAMPOS.filter((c) => c.grupo === 'itens_custo').map((c) => c.coluna);
const ROTULOS = Object.fromEntries(CAMPOS.map((c) => [c.coluna.toLowerCase(), c.rotulo]));

/** Linha da transação nova em branco (os padrões do desktop ao clicar em Novo). */
function novo() {
	return Object.fromEntries(CAMPOS.map((c) => [c.coluna, c.padrao]));
}

const texto = (v) => (v === null || v === undefined ? '' : String(v));
const numero = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const mapa = (v) => {
	const s = texto(v).toUpperCase().replace(/[^SN]/g, '');
	return (s + 'N'.repeat(12)).slice(0, 12);
};
const algumS = (v) => /S/.test(texto(v));

/** Valor do corpo convertido e conferido pelo tipo do campo; devolve { valor } ou { problema }. */
function converter(campo, bruto) {
	if (campo.tipo === 'texto') {
		const v = texto(bruto).trim();
		if (campo.tamanho && v.length > campo.tamanho) return { problema: `${campo.rotulo}: até ${campo.tamanho} caracteres` };
		return { valor: v };
	}
	if (campo.tipo === 'sn') {
		const v = texto(bruto).toUpperCase();
		if (!['S', 'N'].includes(v)) return { problema: `${campo.rotulo}: informe S ou N` };
		return { valor: v };
	}
	if (campo.tipo === 'lista') {
		const v = texto(bruto);
		if (campo.nulo && v === '') return { valor: null };
		if (!Object.prototype.hasOwnProperty.call(campo.valores, v)) return { problema: `${campo.rotulo}: valor inválido` };
		return { valor: v };
	}
	if (campo.tipo === 'mapa') {
		const v = texto(bruto).toUpperCase();
		if (!/^[SN]{12}$/.test(v)) return { problema: `${campo.rotulo}: informe 12 posições S ou N` };
		return { valor: v };
	}
	// vínculo: código inteiro; 0/vazio = sem vínculo (NULL nos campos que aceitam nulo)
	if (bruto === null || bruto === undefined || bruto === '' || Number(bruto) === 0) return { valor: campo.nulo ? null : 0 };
	const n = Number(bruto);
	if (!Number.isInteger(n) || n < 0) return { problema: `${campo.rotulo}: código inválido` };
	return { valor: n };
}

/** Tipos que a coluna da nota de débito/crédito aceita na base: lista, true (todos) ou false (sem a coluna). */
const tiposNaBase = (campo, contexto) => (campo.notaDebito ? contexto.notaDebito : campo.notaCredito ? contexto.notaCredito : true);
const naBase = (campo, contexto) => !!tiposNaBase(campo, contexto);
const aceitoNaBase = (campo, valor, contexto) => {
	const tipos = tiposNaBase(campo, contexto);
	return !Array.isArray(tipos) || valor === '' || tipos.includes(valor);
};

/*
 * Junta o corpo à linha "anterior", aplica as regras do desktop e devolve { registro, problemas }.
 * Campos do corpo fora do catálogo são ignorados (inclusive os só de consulta).
 */
function montar(anterior, corpo = {}, contexto = {}) {
	const r = { ...anterior };
	const problemas = [];
	const editora = !!contexto.editora;

	for (const campo of CAMPOS) {
		const chave = campo.coluna.toLowerCase();
		if (corpo[chave] === undefined) continue;
		if (campo.editora && !editora) continue; // sem o módulo Editora: o valor gravado fica como está
		if (!naBase(campo, contexto)) continue; // base sem a coluna da nota de débito/crédito
		const { valor, problema } = converter(campo, corpo[chave]);
		if (problema) problemas.push(problema);
		else if (valor && !aceitoNaBase(campo, valor, contexto)) problemas.push(`${campo.rotulo}: a base ainda não aceita "${campo.valores[valor]}" (peça ao suporte para aplicar o script do banco)`);
		else r[campo.coluna] = valor;
	}
	if (problemas.length) return { registro: r, problemas };

	// Valores que só existem no formato do desktop (lidos de bases antigas)
	// (DECIMAL_PROD_UNIT 0 e 1 significam "parâmetro da empresa"; o 0 gravado fica como está)
	if (anterior && Number(anterior.DECIMAL_PROD_UNIT) === 0 && Number(r.DECIMAL_PROD_UNIT) === 1) r.DECIMAL_PROD_UNIT = 0;
	const anteriorDe = (coluna) => (anterior ? anterior[coluna] : POR_COLUNA[coluna].padrao);
	const travar = (coluna) => { r[coluna] = anteriorDe(coluna); };
	const tipo = texto(r.TIPO);
	const em = (...tipos) => tipos.includes(tipo);

	// 1) Tipo da transação (TipoTransacao)
	if (em('C', 'H', 'P')) r.ENT_SAI = 'E';
	if (em('V')) r.ENT_SAI = 'S';
	if (!em('O', 'L')) {
		if (r.ENT_SAI === 'E') r.CLI_FOR = em('P', 'D') ? 'C' : 'F';
		else r.CLI_FOR = em('D') ? 'F' : 'C';
	}
	if (em('C', 'H', 'T', 'V')) r.REFERENCIAR = 'N';
	if (em('H')) r.PRODUTOS = 'N';
	if (em('D')) r.PRODUTOS = 'S';
	if (em('L', 'H', 'D', 'P')) r.SERVICOS = 'N';
	if (em('D', 'P')) r.GERA_FINANCEIRO = 'N';
	if (em('L', 'H', 'P')) r.INTEGRACAO = 'S';
	if (!em('L', 'O', 'T')) r.TRANSF_IMPOSTOS = 'N';
	if (!em('V')) r.REFERENCIAR_DEVOLUCAO = 'N';
	if (em('L', 'V')) {
		if (contexto.faturarAutomatico === 'S') r.FATURAR_AUTOMATICO = 'S';
	} else r.FATURAR_AUTOMATICO = 'N';
	if (!em('P')) {
		r.TRANS_PERMUTA = 0;
		r.ENTRADA_PERMUTA_OBRIGATORIO = 'N';
		r.TOTAL_ENTRADA_DESCONTO_PERMUTA = 'N';
	} else if (!numero(r.TRANS_PERMUTA)) problemas.push('Informe a transação de venda da permuta');
	if (!em('C')) {
		travar('NOTA_PRODUTOR_RURAL');
		r.IMPORTAR_XML_NFE = 'N';
	}
	if (!em('V')) travar('GERAR_CTE');
	if (!em('L')) travar('CST_ICMS_ST_NOTA_COMPLEMENTO');
	if (editora && r.REENVIO_PRODUTO_EDICOES === 'S') r.GERA_FINANCEIRO = 'N';

	// 2) Entrada/saída: faturamento de entrada na empresa destino só na saída de transferência ou venda
	const gerarEntrada = numero(r.FILIAL_DESTINO) > 0 || numero(r.TRANS_DESTINO) > 0 || numero(r.FORNEC_ORIGEM) > 0;
	if (!(r.ENT_SAI === 'S' && em('T', 'V')) || !gerarEntrada) {
		r.FILIAL_DESTINO = 0;
		r.TRANS_DESTINO = 0;
		r.FORNEC_ORIGEM = 0;
	} else {
		if (!numero(r.FILIAL_DESTINO)) problemas.push('Informe a empresa destino do faturamento de entrada');
		if (!numero(r.TRANS_DESTINO)) problemas.push('Informe a transação de entrada da empresa destino');
		if (!numero(r.FORNEC_ORIGEM)) problemas.push('Informe o fornecedor (empresa origem) do faturamento de entrada');
	}
	if (r.ENT_SAI === 'E') r.GERAR_LOTE_MONTAGEM = 'N';

	// 3) Referenciar faturamento
	if (r.REFERENCIAR === 'S') {
		r.TRIBUT = 'S';
		r.COMISSAO = 'N';
	} else {
		r.CONSIDERAR_ORIGEM = 'N';
		r.REFERENCIAR_NFCE = 'N';
		r.ALTERAR_VALOR_PRODUTO_DEVOLUCAO = 'N';
		const comissaoLivre = r.CLI_FOR !== 'F' && (em('V', 'P', 'O') || (em('D') && r.ENT_SAI === 'E'));
		if (!comissaoLivre) r.COMISSAO = 'N';
		if (em('L')) r.TRIBUT = 'S';
	}
	// Nota de débito de pagamento antecipado: tributos ligados (a nota sai sem ICMS e PIS/COFINS, mas o IBS/CBS vem da regra fiscal)
	const pagamentoAntecipado = r.TIPO_NOTA_DEBITO === 'PAGAMENTO_ANTECIPADO';
	if (pagamentoAntecipado) r.TRIBUT = 'S';
	if (r.TRIBUT !== 'S') {
		r.EXIG_ISS = 'NI';
		r.CREDITAR_TRIBUTO = 'N';
	}
	if (r.COMISSAO !== 'S') r.EXIGIR_INDIC = 'N';

	// 4) Produtos e serviços
	if (r.PRODUTOS === 'S') {
		if (r.ENT_SAI !== 'S') {
			r.TAB_PRECOS = 0;
			r.ESTOQUE = 'S';
		}
		// Sem tipo marcado (bases antigas, transações criadas por SQL) o desktop abre com todos marcados
		if (!algumS(r.TIPOS_PROD) && corpo.tipos_prod === undefined) {
			r.TIPOS_PROD = 'S'.repeat(12);
			if (!algumS(r.MOV_ESTOQUE)) r.MOV_ESTOQUE = 'S'.repeat(12);
		}
		const tipos = mapa(r.TIPOS_PROD);
		if (!algumS(tipos)) problemas.push('Com "Aceita produtos", marque ao menos um tipo de produto');
		r.TIPOS_PROD = tipos;
		r.MOV_ESTOQUE = mapa(r.MOV_ESTOQUE).split('').map((m, i) => (tipos[i] === 'S' ? m : 'N')).join('');
	} else {
		r.TAB_PRECOS = 0;
		r.TIPOS_PROD = 'N'.repeat(12);
		r.MOV_ESTOQUE = 'N'.repeat(12);
		r.MOV_SALDO = 'N';
		r.ESTOQUE = 'S';
		r.COMIS_REPASSE_PROD = 'N';
		r.CUSTO_REPASSE_PROD = 'N';
		r.MOV_ESTOQUE_REPASSE_PROD = 'N';
		r.DECIMAL_PROD_UNIT = Number(anteriorDe('DECIMAL_PROD_UNIT')) === 0 ? 0 : 1;
		r.DECIMAL_PROD_QTDE = -1;
		r.INSERIR_PRODUTOS_INATIVOS = 'N';
	}
	if (r.SERVICOS !== 'S') {
		r.COMIS_REPASSE_SERV = 'N';
		r.CUSTO_REPASSE_SERV = 'N';
	}

	// 5) Financeiro e integração
	if (r.GERA_FINANCEIRO !== 'S') r.TOTAL_NF = 'A';
	if (r.GERA_CREDITO !== 'CREDITO') travar('CARAC_CREDITO');
	if (r.INTEGRACAO === 'S') r.EXCLUIR_PEDIDO = 'N';
	if (r.INTEGRACAO === 'S' || r.EXCLUIR_PEDIDO === 'S') r.SITUACAO_PEDIDO = 'N';

	// 6) Faturar automático: só a série 1 (com numeração automática, conferida no banco) e plano de contas obrigatório
	if (r.FATURAR_AUTOMATICO === 'S') {
		r.SERIE2 = 0; r.SERIE3 = 0; r.SERIE4 = 0; r.SERIE5 = 0;
		if (!numero(r.CENTRO_CUSTO)) problemas.push('Com "Faturar automático", informe o plano de contas');
	}
	if (!numero(r.SERIE1)) problemas.push('Informe a série 1');

	// 7) Custos: livres só no tipo Compra; os itens do custo médio seguem o recálculo e o regime da empresa
	if (!em('C')) {
		r.CUSTO = 'N';
		r.ALT_ULT_CUSTO = 'N';
	}
	if (['N', 'M', 'L'].includes(r.CUSTO)) r.ATUAL_CUSTO = 'M';
	if (r.CUSTO === 'M') { if (!['M', 'S'].includes(r.BLOQ_PROD)) r.BLOQ_PROD = 'S'; } else if (r.CUSTO !== 'P') r.BLOQ_PROD = 'N';
	const itens = {
		E: ITENS_CUSTO,
		A: ['CUSTO_SOMAR_OUTRAS_DESPESAS', 'CUSTO_SOMAR_FRETE', 'CUSTO_SOMAR_SEGURO'],
		I: ['CUSTO_SOMAR_IPI', 'CUSTO_SUBTRAIR_ICMS', 'CUSTO_SOMAR_ICMS_RECOLHIDO', 'CUSTO_SOMAR_ICMS_ST', 'CUSTO_SOMAR_OUTRAS_DESPESAS', 'CUSTO_SOMAR_FRETE', 'CUSTO_SOMAR_SEGURO'],
	}[r.CUSTO];
	if (r.CUSTO !== 'P') ITENS_CUSTO.forEach((c) => { r[c] = itens && itens.includes(c) ? 'S' : 'N'; });
	if (contexto.regime !== 'N') r.CUSTO_SUBTRAIR_ICMS = 'N';
	if (contexto.regime !== 'S') r.CUSTO_SOMAR_DIFAL = 'N';

	// 8) Estoque
	if (r.MOVIMENTAR_PRODUTO_ORIGEM !== 'S') r.MOVIMENT_ESTOQUE_PRODUTO_ORIGEM = 'N';

	// 9) Notas de débito e de crédito (CADTRANSACOES.pas, validarNotaDebitoCredito): um tipo só, débito na saída, crédito na
	// entrada e nunca em nota de ajuste. Estoque, financeiro e tributos dos demais tipos ficam como o usuário configurar
	if (r.TIPO_NOTA_DEBITO && r.TIPO_NOTA_CREDITO) problemas.push('A transação não pode ser de nota de débito e de nota de crédito ao mesmo tempo');
	if (r.TIPO_NOTA_DEBITO && !pagamentoAntecipado && r.ENT_SAI !== 'S') problemas.push('A nota de débito precisa de uma transação de saída');
	if (r.TIPO_NOTA_CREDITO && r.ENT_SAI !== 'E') problemas.push('A nota de crédito precisa de uma transação de entrada');
	if ((r.TIPO_NOTA_DEBITO || r.TIPO_NOTA_CREDITO) && r.NOTA_DE_AJUSTE === 'S') problemas.push('A transação de nota de débito ou de crédito não pode ser também nota de ajuste');

	// Nota de débito de pagamento antecipado (finalidade 6): saída para cliente, de venda ou outras saídas, sem
	// estoque, financeiro, crédito nem comissão (services/vendas/nota_debito_antecipacao)
	if (pagamentoAntecipado) {
		if (r.ENT_SAI !== 'S' || r.CLI_FOR !== 'C' || !em('V', 'O')) problemas.push('A nota de débito de pagamento antecipado precisa de uma transação de saída para cliente, do tipo Venda ou Outras saídas');
		if (r.PRODUTOS !== 'S') problemas.push('A nota de débito de pagamento antecipado precisa aceitar produtos (os itens são os do pedido)');
		r.GERA_FINANCEIRO = 'N';
		r.TOTAL_NF = 'A';
		r.GERA_CREDITO = 'NAO_GERAR';
		travar('CARAC_CREDITO');
		r.COMISSAO = 'N';
		r.EXIGIR_INDIC = 'N';
		r.MOV_ESTOQUE = 'N'.repeat(12);
		r.MOV_SALDO = 'N';
		r.FATURAR_AUTOMATICO = 'N';
		r.REFERENCIAR = 'N';
	}

	// 10) Identificação
	if (!texto(r.NOME).trim()) problemas.push('Informe o nome');
	if (!texto(r.NATUREZA).trim()) problemas.push('Informe a natureza da operação');
	if (!TIPOS[tipo]) problemas.push('Tipo inválido');

	return { registro: r, problemas };
}

/** Colunas do catálogo cujo valor mudou (comparação de texto: 1 e '1' são iguais; 0 e NULL não). */
function alteradas(anterior, registro) {
	return CAMPOS.map((c) => c.coluna).filter((c) => {
		const a = anterior ? anterior[c] : undefined;
		const d = registro[c];
		if ((a === null || a === undefined) !== (d === null || d === undefined)) return true;
		return texto(a) !== texto(d);
	});
}

/** Rótulo e texto legível de um valor para o histórico (listas por extenso, tipos de produto pelos nomes). */
function paraLog(linha) {
	if (!linha) return null;
	const dados = {};
	for (const c of CAMPOS) {
		const v = linha[c.coluna];
		const chave = c.coluna.toLowerCase();
		if (c.tipo === 'lista') dados[chave] = v === null || v === undefined ? '' : (c.valores[String(v)] ?? v);
		else if (c.tipo === 'mapa') dados[chave] = mapa(v).split('').map((m, i) => (m === 'S' ? TIPOS_PRODUTO[i] : null)).filter(Boolean).join(', ') || 'Nenhum';
		else dados[chave] = v;
	}
	dados.filial = linha.FILIAL;
	return dados;
}

/** Catálogo para a tela (GET /transacoes/campos): seções, campos editáveis e só de consulta. */
function catalogo({ editora = false, notaDebito = false, notaCredito = false } = {}) {
	const contexto = { notaDebito, notaCredito };
	const publico = (c, somenteLeitura) => ({
		campo: c.coluna.toLowerCase(), secao: c.secao, rotulo: c.rotulo, ajuda: c.ajuda || '', tipo: c.tipo,
		...(c.valores ? { opcoes: (c.ordem || Object.keys(c.valores)).filter((v) => aceitoNaBase(c, v, contexto)).map((v) => ({ valor: String(v), texto: c.valores[v] })) } : {}),
		...(c.busca ? { busca: c.busca } : {}), ...(c.grupo ? { grupo: c.grupo } : {}), ...(c.regime ? { regime: c.regime } : {}),
		...(c.obrigatorio ? { obrigatorio: true } : {}), ...(c.tamanho ? { tamanho: c.tamanho } : {}),
		padrao: c.padrao === undefined ? null : c.padrao, somente_leitura: !!somenteLeitura,
	});
	return {
		secoes: SECOES,
		campos: CAMPOS.filter((c) => c.secao !== 'identificacao' && (!c.editora || editora) && naBase(c, contexto)).map((c) => publico(c, false)),
		somente_leitura: SO_LEITURA.map((c) => publico(c, true)),
		tipos_produto: TIPOS_PRODUTO,
	};
}

/** Campos que a base tem (sem as colunas da nota de débito e de crédito, elas ficam de fora do INSERT). */
const camposDaBase = (contexto = {}) => CAMPOS.filter((c) => naBase(c, contexto));

module.exports = { camposDaBase, CAMPOS, SO_LEITURA, SECOES, TIPOS, TIPOS_PRODUTO, ROTULOS, POR_COLUNA, novo, montar, alteradas, paraLog, catalogo, mapa };
