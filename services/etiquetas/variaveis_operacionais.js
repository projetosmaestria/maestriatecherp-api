/*
 * Variáveis das etiquetas de ordem de serviço, recebimento, produção (entrada e apontamento da operação) e ordem de
 * produção. `desktop` = código do campo no modelo do SAX desktop (EtiquetaOrc.pas, EtiqReceb.pas e as etiquetas do PPCP).
 * O catálogo por origem é montado em services/etiquetas/variaveis.js; a leitura, em services/etiquetas/dados_operacionais.js.
 */
const v = (chave, rotulo, tipo, exemplo, extra = {}) => ({ chave, rotulo, tipo, exemplo, ...extra });

const ORIGENS = {
	ORDEM_SERVICO: { rotulo: 'Ordem de serviço', unidades: ['DOCUMENTO'] },
	RECEBIMENTO: { rotulo: 'Recebimento (título)', unidades: ['DOCUMENTO'] },
	ENTRADA: { rotulo: 'Entrada da operação (produção)', unidades: ['DOCUMENTO'] },
	APONTAMENTO: { rotulo: 'Apontamento da operação (produção)', unidades: ['DOCUMENTO'] },
	ORDEM_PRODUCAO: { rotulo: 'Ordem / lote de produção', unidades: ['DOCUMENTO'] },
};

// ---------------------------------------------------------------- ordem de serviço (cad_orca, TIPO 3)
const OS = [
	v('os.numero', 'Número da OS', 'numero', '845', { desktop: 'A0', sql: 'cad_orca.CODIGO' }),
	v('os.identificacao', 'Identificação interna', 'texto', 'OS-2026/118', { desktop: 'A1', sql: 'cad_orca.ID_INTERNA' }),
	v('os.data', 'Data de cadastro', 'data', '10/11/2026', { desktop: 'A2', sql: 'cad_orca.DATA_CADASTRO' }),
	v('os.hora', 'Hora de cadastro', 'texto', '09:15', { desktop: 'A3', sql: 'cad_orca.HORA_CADASTRO' }),
	v('os.previsao', 'Previsão de entrega', 'data', '20/11/2026', { desktop: 'A4', sql: 'cad_orca.PREVISAO_ENTREGA' }),
	v('os.previsao_hora', 'Hora prevista de entrega', 'texto', '16:00', { desktop: 'A5', sql: 'cad_orca.HORA_PREVISAO' }),
	v('os.observacao_entrega', 'Informações de entrega', 'texto', 'Retirar no balcão', { desktop: 'A6', sql: 'cad_orca.INFO_ENTREGA' }),
	v('os.aprovacao', 'Data de aprovação', 'data', '12/11/2026', { desktop: 'A7', sql: 'cad_orca.DATA_APROV' }),
	v('os.aprovacao_hora', 'Hora de aprovação', 'texto', '14:20', { desktop: 'A8', sql: 'cad_orca.HORA_APROV' }),
	v('os.inicio', 'Data de início', 'data', '13/11/2026', { desktop: 'A9', sql: 'cad_orca.DATA_INICIO' }),
	v('os.inicio_hora', 'Hora de início', 'texto', '08:00', { desktop: 'B0', sql: 'cad_orca.HORA_INICIO' }),
	v('os.termino', 'Data de término', 'data', '18/11/2026', { desktop: 'B1', sql: 'cad_orca.DATA_TERMINO' }),
	v('os.termino_hora', 'Hora de término', 'texto', '17:30', { desktop: 'B2', sql: 'cad_orca.HORA_TERMINO' }),
	v('os.contato', 'Contato', 'texto', 'Mariana Souza', { desktop: 'B3', sql: 'cad_orca.CONTATO' }),
	v('os.tipo_codigo', 'Tipo de OS (código)', 'numero', '1', { desktop: 'B4', sql: 'cad_orca.TIPO_OS' }),
	v('os.tipo', 'Tipo de OS', 'texto', 'Manutenção corretiva', { desktop: 'B5', sql: 'tipos_os.DESCRICAO' }),
	v('os.local', 'Interna ou externa', 'texto', 'INTERNA', { desktop: 'B6', sql: 'cad_orca.EXT_INT_OS' }),
	v('os.nota_entrada', 'Nota de entrada', 'texto', '1523', { desktop: 'C2', sql: 'cad_orca.NF_ENT_OS' }),
	v('os.pedido', 'Pedido da OS', 'texto', '4471', { desktop: 'C3', sql: 'cad_orca.pedido_os' }),
	v('os.complemento', 'Complemento', 'texto', 'Trocar vedação', { desktop: 'C4', sql: 'cad_orca.COMPLEMENTO' }),
	v('os.observacoes', 'Observações', 'texto', 'Cliente aguarda orçamento', { desktop: 'C5', sql: 'cad_orca.OBSERVACOES' }),
	v('os.observacoes2', 'Observações 2', 'texto', 'Testar antes de entregar', { desktop: 'C6', sql: 'cad_orca.OBSERVACOES2' }),
	v('os.mensagem_tecnica', 'Mensagem técnica da empresa', 'texto', 'Equipamento testado', { desktop: 'C7', sql: 'empresas.MENS_TEC' }),
	v('os.garantia', 'Garantia (texto da empresa)', 'texto', '90 dias', { desktop: 'C8', sql: 'empresas.GARANTIA' }),
	v('os.validade', 'Validade (texto da empresa)', 'texto', '15 dias', { desktop: 'C9', sql: 'empresas.VALIDADE' }),
	v('os.valor_total', 'Valor total', 'moeda', '350,00', { sql: 'cad_orca.TOTAL_GERAL' }),
	v('os.tecnico_codigo', 'Técnico / vendedor (código)', 'numero', '12', { desktop: 'E5', sql: 'cad_orca.VENDEDOR' }),
	v('os.tecnico', 'Técnico / vendedor', 'texto', 'Carlos Pereira', { desktop: 'E6', sql: 'cad_vend.NOME' }),
	v('os.tecnico_apelido', 'Técnico / vendedor (apelido)', 'texto', 'Carlos', { desktop: 'E7', sql: 'cad_vend.APELIDO' }),
	v('os.tecnico_endereco', 'Técnico: endereço', 'texto', 'Rua das Oficinas, 80', { desktop: 'E8', sql: 'cad_vend.ENDERECO' }),
	v('os.tecnico_bairro', 'Técnico: bairro', 'texto', 'Zona 07', { desktop: 'E9', sql: 'cad_vend.BAIRRO' }),
	v('os.tecnico_cep', 'Técnico: CEP', 'codigo', '87030-000', { desktop: 'F0', sql: 'cad_vend.CEP' }),
	v('os.tecnico_cidade_uf', 'Técnico: cidade - UF', 'texto', 'Maringá - PR', { desktop: 'F1', sql: 'cad_vend.CIDADE - ESTADO' }),
	v('os.tecnico_telefone', 'Técnico: telefone', 'texto', '(44) 3025-1001', { desktop: 'F2', sql: 'cad_vend.TELEFONE' }),
	v('os.tecnico_celular', 'Técnico: celular', 'texto', '(44) 99811-2233', { desktop: 'F3', sql: 'cad_vend.CELULAR' }),
	v('os.tecnico_email', 'Técnico: e-mail', 'texto', 'carlos@exemplo.com.br', { desktop: 'F4', sql: 'cad_vend.EMAIL' }),
];
const EMAIL_CLIENTE = v('cliente.email', 'E-mail', 'texto', 'compras@horizonte.com.br', { desktop: 'E4', sql: 'cad_clie.EMAIL' });
const EQUIPAMENTO = [
	v('equipamento.codigo', 'Código', 'numero', '31', { desktop: 'B7', sql: 'cad_orca.COD_PROD_OS (ou COD_PROD_OS_LOCACAO)' }),
	v('equipamento.descricao', 'Descrição', 'texto', 'Furadeira de bancada', { desktop: 'B8', sql: 'prod_clie.DESCRICAO (locação: cad_prod.DESCRICAO)' }),
	v('equipamento.serie', 'Número de série', 'codigo', 'FB-20931', { desktop: 'B9', sql: 'prod_clie.SERIE (locação: lotes_series.SERIE)' }),
	v('equipamento.patrimonio', 'Patrimônio', 'texto', 'PAT-118', { desktop: 'C0', sql: 'prod_clie.PATRIMONIO (locação: cad_orca.PATR_PROD_OS)' }),
	v('equipamento.lote', 'Lote (locação)', 'codigo', 'L2611', { desktop: 'C1', sql: 'lotes_series.LOTE' }),
	v('equipamento.modelo', 'Modelo', 'texto', 'FB-16', { desktop: 'T10', sql: 'prod_clie.MODELO' }),
	v('equipamento.voltagem', 'Voltagem', 'texto', '220 V', { desktop: 'T11', sql: 'prod_clie.VOLTAGEM' }),
	v('equipamento.cor', 'Cor', 'texto', 'Azul', { desktop: 'T12', sql: 'prod_clie.COR' }),
	v('equipamento.acessorio', 'Acessórios', 'texto', 'Chave de mandril', { desktop: 'T13', sql: 'prod_clie.ACESSORIO' }),
	v('equipamento.observacao_cliente', 'Observação do cliente', 'texto', 'Faz barulho ao ligar', { desktop: 'T14', sql: 'prod_clie.OBSERVACAO_CLIENTE' }),
	v('equipamento.observacao_oficina', 'Observação da oficina', 'texto', 'Rolamento gasto', { desktop: 'T15', sql: 'prod_clie.OBSERVACAO_OFICINA' }),
	v('equipamento.defeito', 'Defeito', 'texto', 'Não liga', { desktop: 'T16', sql: 'prod_clie.DEFEITO' }),
	v('equipamento.maquina_codigo', 'Máquina (código)', 'numero', '7', { desktop: 'T17', sql: 'prod_clie.MAQUINA_ID' }),
	v('equipamento.maquina', 'Máquina', 'texto', 'Furadeira', { desktop: 'T18', sql: 'maquinas.DESCRICAO' }),
	v('equipamento.marca_codigo', 'Marca (código)', 'numero', '15', { desktop: 'T19', sql: 'prod_clie.MARCA_ID' }),
	v('equipamento.marca', 'Marca', 'texto', 'Exemplo Tools', { desktop: 'T20', sql: 'cad_pmar.DESCRICAO' }),
];
const OS_ENDERECO_SQL = { nome: 'cad_orca.NOME_CLIENTE_ENTREGA (ou cad_clie.NOME)', endereco: 'cad_orca.*_CLI quando preenchido; senão o de entrega (cad_clie.*_E) ou o principal' };

// ---------------------------------------------------------------- recebimento (ct_receb)
const TITULO = [
	v('titulo.codigo', 'Código do título', 'numero', '2210', { sql: 'ct_receb.CODIGO' }),
	v('titulo.documento', 'Documento', 'texto', '1523-1/3', { desktop: 'A0', sql: 'ct_receb.DOCUMENTO' }),
	v('titulo.boleto', 'Número do boleto (nosso número)', 'codigo', '00000123456', { desktop: 'A1', sql: 'ct_receb.NUM_BLOQUETO' }),
	v('titulo.lancamento', 'Data de lançamento', 'data', '10/11/2026', { desktop: 'A2', sql: 'ct_receb.DATA_LANCAMENTO' }),
	v('titulo.vencimento', 'Vencimento', 'data', '10/12/2026', { desktop: 'A3', sql: 'ct_receb.VENCIMENTO' }),
	v('titulo.competencia', 'Competência', 'data', '10/11/2026', { desktop: 'A4', sql: 'ct_receb.COMPETENCIA' }),
	v('titulo.valor', 'Valor', 'moeda', '1.250,00', { desktop: 'A5', sql: 'ct_receb.VALOR' }),
	v('titulo.tipo', 'Tipo de recebimento', 'texto', 'Boleto bancário', { desktop: 'A6', sql: 'tip_rece.NOME' }),
	v('titulo.parcela', 'Parcela', 'texto', '1', { sql: 'ct_receb.PARCELA' }),
	v('titulo.historico', 'Histórico', 'texto', 'Venda de materiais', { sql: 'ct_receb.HISTORICO' }),
];
const COBRANCA_SQL = 'cad_clie.*_C quando o endereço de cobrança está preenchido; senão o principal';
const COBRANCA = [
	v('cobranca.endereco', 'Endereço (rua)', 'texto', 'Rua das Acácias', { desktop: 'C5', sql: COBRANCA_SQL }),
	v('cobranca.numero', 'Número', 'texto', '450', { sql: COBRANCA_SQL }),
	v('cobranca.complemento', 'Complemento', 'texto', 'Sala 3', { sql: COBRANCA_SQL }),
	v('cobranca.endereco_completo', 'Endereço completo (rua, número - complemento)', 'texto', 'Rua das Acácias, 450 - Sala 3', { sql: COBRANCA_SQL }),
	v('cobranca.bairro', 'Bairro', 'texto', 'Jardim Alvorada', { desktop: 'C6', sql: COBRANCA_SQL }),
	v('cobranca.cep', 'CEP', 'codigo', '87033-120', { desktop: 'C7', sql: COBRANCA_SQL }),
	v('cobranca.cidade', 'Cidade', 'texto', 'Maringá', { sql: COBRANCA_SQL }),
	v('cobranca.uf', 'UF', 'codigo', 'PR', { sql: COBRANCA_SQL }),
	v('cobranca.cidade_uf', 'Cidade - UF', 'texto', 'Maringá - PR', { desktop: 'C8', sql: COBRANCA_SQL }),
];

// ---------------------------------------------------------------- produção
const OPERACAO = [
	v('operacao.producao', 'Ordem de produção', 'numero', '1001', { desktop: 'A00', sql: 'operacao_producao.PRODUCAO' }),
	v('operacao.codigo', 'Código da operação', 'numero', '19', { desktop: 'A02', sql: 'operacao_producao.CODIGO_OP' }),
	v('operacao.descricao', 'Operação', 'texto', 'Preparação dos cabos', { desktop: 'A05', sql: 'operacao_producao.DESCRICAO' }),
	v('operacao.situacao', 'Situação da operação', 'texto', 'EM ANDAMENTO', { desktop: 'A04', sql: 'apontamento.SITUACAO' }),
	v('operacao.codigo_barras', 'Código de barras da operação', 'codigo', '1001000000019', { desktop: 'A06', sql: 'operacao_producao.COD_BARRAS' }),
	v('operacao.prioridade', 'Prioridade (sequência)', 'numero', '1', { desktop: 'A07', sql: 'apontamento.PRIORIDADE' }),
	v('operacao.tempo_previsto', 'Tempo previsto', 'texto', '00:20', { desktop: 'A08', sql: 'apontamento.TEMPO_PREV' }),
	v('operacao.tempo_realizado', 'Tempo realizado', 'texto', '00:41', { desktop: 'A09', sql: 'apontamento.TEMPO_GASTO' }),
	v('operacao.produzido', 'Total produzido na operação', 'quantidade', '10', { desktop: 'A10', sql: 'SUM(apontamento_detalhe.PRODUZIDO)' }),
	v('operacao.perdido', 'Total perdido na operação', 'quantidade', '0', { desktop: 'A11', sql: 'SUM(apontamento_detalhe.PERDIDO)' }),
	v('operacao.recurso', 'Recurso', 'texto', 'Bancada 2', { desktop: 'A12', sql: 'recursos.NOME' }),
	v('operacao.celula', 'Célula de trabalho', 'texto', 'Montagem elétrica', { desktop: 'A13', sql: 'celulas_trab.NOME' }),
];
const ENTRADA = [
	v('entrada.codigo', 'Código da entrada', 'numero', '138', { sql: 'apontamento_entrada.ID_ENTRADA' }),
	v('entrada.quantidade', 'Quantidade', 'quantidade', '10', { desktop: 'B02', sql: 'apontamento_entrada.QUANTIDADE' }),
	v('entrada.data', 'Data', 'data', '10/11/2026', { desktop: 'B03', sql: 'apontamento_entrada.DATA_ENTRADA' }),
	v('entrada.hora', 'Hora', 'texto', '08:15', { desktop: 'B04', sql: 'apontamento_entrada.HORA_ENTRADA' }),
	v('entrada.fornecedor', 'Fornecedor (código / razão social)', 'texto', '45 / Indústria Exemplo S.A.', { desktop: 'B05', sql: 'apontamento_entrada.COD_FORNECEDOR / cad_forn.RAZAO_SOCIAL' }),
	v('entrada.codigo_barras', 'Código de barras da entrada', 'codigo', '0000191000001', { desktop: 'B06', sql: 'apontamento_entrada.COD_BARRAS_ENTRADA' }),
];
const APONTAMENTO = [
	v('apontamento.codigo', 'Código do apontamento', 'numero', '227', { sql: 'apontamento_detalhe.ID_APONTAMENTO' }),
	v('apontamento.inicio', 'Data de início', 'data', '10/11/2026', { sql: 'apontamento_detalhe.DATA_INICIO' }),
	v('apontamento.inicio_hora', 'Hora de início', 'texto', '08:00', { sql: 'apontamento_detalhe.HORA_INICIO' }),
	v('apontamento.fim', 'Data de término', 'data', '10/11/2026', { sql: 'apontamento_detalhe.DATA_FIM' }),
	v('apontamento.fim_hora', 'Hora de término', 'texto', '09:00', { sql: 'apontamento_detalhe.HORA_FIM' }),
	v('apontamento.produzido', 'Quantidade produzida', 'quantidade', '8', { sql: 'apontamento_detalhe.PRODUZIDO' }),
	v('apontamento.perdido', 'Quantidade perdida', 'quantidade', '0', { sql: 'apontamento_detalhe.PERDIDO' }),
	v('apontamento.cadastro', 'Data de cadastro', 'data', '10/11/2026', { sql: 'apontamento_detalhe.DATA_CADASTRO' }),
	v('apontamento.fornecedor', 'Fornecedor (código / razão social)', 'texto', '45 / Indústria Exemplo S.A.', { sql: 'apontamento_detalhe.COD_FORNECEDOR / cad_forn.RAZAO_SOCIAL' }),
	v('apontamento.codigo_barras', 'Código de barras do apontamento', 'codigo', '0000132000226', { sql: 'apontamento_detalhe.COD_BARRAS_APONTAMENTO' }),
	v('apontamento.codigo_barras_entrada', 'Código de barras da entrada', 'codigo', '0000191000001', { sql: 'apontamento_detalhe.COD_BARRAS_ENTRADA' }),
];
const ORDEM = [
	v('ordem.numero', 'Número da ordem', 'numero', '1001', { sql: 'producoes.CODIGO' }),
	v('ordem.codigo_producao', 'Código da produção', 'texto', 'OP-1001', { sql: 'producoes.COD_PRODUCAO' }),
	v('ordem.lote_producao', 'Lote de produção (número)', 'numero', '12', { sql: 'producoes.LOTE_PRODUCAO' }),
	v('ordem.lote_previsao_inicio', 'Início previsto do lote de produção', 'data', '10/11/2026', { sql: 'lotes_producao.previsao_inicio' }),
	v('ordem.lote_previsao_fim', 'Término previsto do lote de produção', 'data', '20/11/2026', { sql: 'lotes_producao.previsao_fim' }),
	v('ordem.serie_lote', 'Lote / série do produto', 'codigo', 'L2611', { sql: 'producoes.LOTE' }),
	v('ordem.quantidade', 'Quantidade da ordem', 'quantidade', '10', { sql: 'producoes.QUANTIDADE' }),
	v('ordem.quantidade_produzida', 'Quantidade produzida (última operação)', 'quantidade', '8', { sql: 'SUM(apontamento_detalhe.PRODUZIDO) da operação de maior prioridade' }),
	v('ordem.inicio', 'Início da produção', 'data', '10/11/2026', { sql: 'producoes.INICIO' }),
	v('ordem.previsao', 'Previsão de término', 'data', '20/11/2026', { sql: 'producoes.PREVISAO' }),
	v('ordem.termino', 'Término da produção', 'data', '19/11/2026', { sql: 'producoes.TERMINO' }),
	v('ordem.situacao', 'Situação (Aberta/Encerrada)', 'texto', 'Aberta', { sql: 'producoes.SITUACAO' }),
	v('ordem.observacoes', 'Observações', 'texto', 'Conferir medidas', { sql: 'producoes.OBSERVACOES' }),
];
const PRODUTO_PRODUCAO = [
	v('produto.codigo', 'Código', 'numero', '1043', { desktop: 'A01', sql: 'cad_prod.CODIGO' }),
	v('produto.descricao', 'Descrição', 'texto', 'Quadro de comando trifásico montado com disjuntores', { desktop: 'A03', sql: 'cad_prod.DESCRICAO' }),
	v('produto.descricao_reduzida', 'Descrição reduzida', 'texto', 'Quadro trifásico', { sql: 'cad_prod.DESCR_REDUZ' }),
	...[1, 2, 3].map((n) => v(`produto.descricao_parte${n}`, `Descrição, parte ${n} (até 30 letras, sem cortar palavra)`, 'texto', ['Quadro de comando trifásico', 'montado com disjuntores', ''][n - 1], { sql: 'cad_prod.DESCRICAO' })),
	v('produto.codigo_barras', 'Código de barras (nº do fabricante)', 'codigo', '7891234567895', { desktop: 'B07', sql: 'cad_prod.NUM_FABRICANTE' }),
	v('produto.referencia', 'Identificação 1 (nº original)', 'texto', 'REF-220', { desktop: 'B08', sql: 'cad_prod.NUM_ORIGINAL' }),
	v('produto.outro_codigo', 'Identificação 2 (outro código)', 'texto', 'X-77', { sql: 'cad_prod.OUTRO_COD' }),
	v('produto.codigo_barras_unidade', 'Código de barras da unidade', 'codigo', '17891234567892', { desktop: 'B09', sql: 'unid_prod.CODIGO_BARRAS (unidade de fator 1)' }),
	v('produto.unidade', 'Unidade', 'codigo', 'UN', { sql: 'unid_prod.SIGLA (unidade de fator 1)' }),
	v('produto.grupo', 'Grupo', 'texto', 'Quadros elétricos', { sql: 'cad_pgru.NOME' }),
	v('produto.marca', 'Marca', 'texto', 'Exemplo', { sql: 'cad_pmar.DESCRICAO' }),
	v('produto.ncm', 'Classificação fiscal (NCM)', 'codigo', '8537.10.90', { sql: 'class_fiscal.NCM' }),
	v('produto.referencia_ordem', 'Referência da ordem', 'texto', 'AZUL-40', { sql: 'producoes.referencia' }),
];

// Códigos do desktop que mudam de origem para origem
const DESK_CLIENTE_OS = { codigo: 'D2', nome: 'D3', apelido: 'D4', documento: 'D5', ie: 'D6', telefone: 'E1', residencial: 'E2', celular: 'E3' };
const DESK_ENTREGA_OS = { endereco: 'D7', bairro: 'D8', cep: 'D9' };
const DESK_EMPRESA_OS = {
	'empresa.razao_social': 'F5', 'empresa.fantasia': 'F6', 'empresa.cnpj': 'F7', 'empresa.ie': 'F8', 'empresa.endereco': 'F9', 'empresa.bairro': 'G0',
	'empresa.cep': 'G1', 'empresa.cidade_uf': 'G2', 'empresa.telefone': 'G3', 'empresa.email': 'G5',
};
const DESK_CLIENTE_RECEB = { codigo: 'C0', nome: 'C1', apelido: 'C2', documento: 'C3', ie: 'C4', telefone: 'C9' };
const semDesktop = (lista) => lista.map(({ desktop, ...x }) => x);
const comDesktop = (lista, codigos) => semDesktop(lista).map((x) => (codigos[x.chave] ? { ...x, desktop: codigos[x.chave] } : x));

/** Grupos por origem; `comuns` = { comGrupo, pessoa, ENTREGA, EMPRESA, EXTRAS, GERAL } de services/etiquetas/variaveis.js. */
function catalogo({ comGrupo, pessoa, ENTREGA, EMPRESA, EXTRAS, GERAL }) {
	const fim = (empresa = semDesktop(EMPRESA), textos = EXTRAS, geral = GERAL) => [
		...comGrupo('Empresa', 'documento', empresa),
		...comGrupo('Textos digitados', 'extra', textos),
		...comGrupo('Outros', 'geral', geral),
	];
	return {
		ORDEM_SERVICO: [
			...comGrupo('Ordem de serviço', 'documento', OS),
			...comGrupo('Equipamento', 'documento', EQUIPAMENTO),
			...comGrupo('Cliente', 'documento', [...pessoa('cliente', DESK_CLIENTE_OS), EMAIL_CLIENTE]),
			...comGrupo('Endereço do serviço', 'documento', ENTREGA(DESK_ENTREGA_OS, OS_ENDERECO_SQL).map((x) => (x.chave === 'entrega.cidade_uf' ? { ...x, desktop: 'E0' } : x))),
			// F0–F2 são do técnico na etiqueta da OS: os textos digitados existem só na web
			...fim(comDesktop(EMPRESA, DESK_EMPRESA_OS), semDesktop(EXTRAS), comDesktop(GERAL, { 'geral.data': 'G6', 'geral.data_extenso': 'G7' })),
		],
		RECEBIMENTO: [
			...comGrupo('Título', 'documento', TITULO),
			...comGrupo('Cliente', 'documento', [...pessoa('cliente', DESK_CLIENTE_RECEB), ...semDesktop([EMAIL_CLIENTE])]),
			...comGrupo('Endereço de cobrança', 'documento', COBRANCA),
			...fim(EMPRESA),
		],
		ENTRADA: [
			...comGrupo('Entrada', 'documento', ENTRADA),
			...comGrupo('Operação', 'documento', OPERACAO),
			...comGrupo('Produto', 'documento', PRODUTO_PRODUCAO),
			...comGrupo('Ordem de produção', 'documento', ORDEM),
			...fim(),
		],
		APONTAMENTO: [
			...comGrupo('Apontamento', 'documento', APONTAMENTO),
			...comGrupo('Operação', 'documento', OPERACAO),
			...comGrupo('Produto', 'documento', PRODUTO_PRODUCAO),
			...comGrupo('Ordem de produção', 'documento', ORDEM),
			...fim(),
		],
		ORDEM_PRODUCAO: [
			...comGrupo('Ordem / lote de produção', 'documento', ORDEM),
			...comGrupo('Produto', 'documento', semDesktop(PRODUTO_PRODUCAO)),
			...fim(),
		],
	};
}

module.exports = { ORIGENS, catalogo };
