const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const nextopCampo = require('../../utils/nextop_campo');
const linkCampo = require('../../utils/xkey_pagamentos_campo');
const bbpayCampo = require('../../utils/bbpay_campo');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Tipos de pagamento/recebimento
 * (controllers/financeiro/tipo_recebimento.js). A listagem usa o Sequelize sobre tip_rece (apelido "tip_rece").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

const TIPOS_JUROS = { S: 'Simples', C: 'Composto' };
const BANCOS = {
	bb: ['Banco do Brasil', 'INTEGRACAO_BB_ATIVO'], itau: ['Itaú', 'INTEGRACAO_ITAU_ATIVO'], sicoob: ['Sicoob', 'INTEGRACAO_SICOOB_ATIVO'],
	sicredi: ['Sicredi', 'INTEGRACAO_SICREDI_ATIVO'], inter: ['Inter', 'INTEGRACAO_INTER_ATIVO'], cresol: ['Cresol', 'INTEGRACAO_CRESOL_ATIVO'],
	sisprime: ['Sisprime', 'INTEGRACAO_SISPRIME_ATIVO'],
};
const sn = (coluna) => `IF(${coluna} = 'S', 'S', 'N')`;
const nomeConta = (coluna) => `(SELECT TRIM(c.NOME) FROM ${FIN()}.ct_mvto c WHERE c.CODIGO = ${coluna} AND ${coluna} > 0)`;
// Banco com integração ativa (lista dos ativos, para a coluna e o filtro)
const INTEGRACOES = `CONCAT_WS(', ', ${Object.values(BANCOS).map(([nome, col]) => `IF(tip_rece.${col} = 'S', '${nome}', NULL)`).join(', ')})`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'tip_rece.CODIGO' },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'tip_rece.NOME' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'tip_rece.FILIAL' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'tip_rece.ATIVO' },
		no_site: { rotulo: 'Disponível no site', grupo: 'Identificação', tipo: 'sn', sql: sn('tip_rece.NO_SITE') },
		integracao_forca_vendas: { rotulo: 'Integra com força de vendas', grupo: 'Identificação', tipo: 'sn', sql: sn('tip_rece.INTEGRACAO_FORCA_VENDAS') },

		// Espécie
		dinheiro: { rotulo: 'Dinheiro', grupo: 'Espécie', tipo: 'sn', sql: sn('tip_rece.DINHEIRO') },
		cheque: { rotulo: 'Cheque', grupo: 'Espécie', tipo: 'sn', sql: sn('tip_rece.CHEQUE') },
		cartao: { rotulo: 'Cartão', grupo: 'Espécie', tipo: 'sn', sql: sn('tip_rece.CARTAO') },
		cobranca: { rotulo: 'Cobrança (boleto)', grupo: 'Espécie', tipo: 'sn', sql: sn('tip_rece.COBRANCA') },

		// Contas e movimento
		conta: { rotulo: 'Conta movimento', grupo: 'Contas e movimento', tipo: 'lista', sql: 'tip_rece.CONTA', semValor: '(COALESCE(tip_rece.CONTA, 0) = 0)' },
		movimento_conta: { rotulo: 'Movimenta a conta', grupo: 'Contas e movimento', tipo: 'sn', sql: sn('tip_rece.MOVIMENTO_CONTA') },
		usa_pag_rec_antecipado: { rotulo: 'Usa pagamento/recebimento antecipado', grupo: 'Contas e movimento', tipo: 'sn', sql: sn('tip_rece.USA_PAG_REC_ANTECIPADO') },
		dias_para_compensacao: { rotulo: 'Dias para compensação', grupo: 'Contas e movimento', tipo: 'numero', sql: 'tip_rece.DIAS_PARA_COMPENSACAO' },
		considerar_apenas_dias_uteis: { rotulo: 'Só dias úteis no vencimento', grupo: 'Contas e movimento', tipo: 'sn', sql: sn('tip_rece.CONSIDERAR_APENAS_DIAS_UTEIS') },

		// Encargos
		tipo_juros: { rotulo: 'Tipo de juros', grupo: 'Encargos', tipo: 'lista', valorTexto: true, sql: 'tip_rece.TIPO_JUROS' },
		juros: { rotulo: 'Juros ao dia (%)', grupo: 'Encargos', tipo: 'numero', sql: 'tip_rece.JUROS' },
		multa: { rotulo: 'Multa (%)', grupo: 'Encargos', tipo: 'numero', sql: 'tip_rece.MULTA' },
		dias_multa: { rotulo: 'Dias para a multa', grupo: 'Encargos', tipo: 'numero', sql: 'tip_rece.DIAS_MULTA' },
		tarifa_bancaria: { rotulo: 'Tarifa bancária', grupo: 'Encargos', tipo: 'numero', unidade: 'R$', sql: 'tip_rece.TARIFA_BANCARIA' },

		// Cobrança bancária
		integracao: {
			rotulo: 'Integração bancária ativa', grupo: 'Cobrança bancária', tipo: 'lista', valorTexto: true, sql: 'tip_rece.CODIGO',
			emLista: (valores) => `(${Object.entries(BANCOS).map(([chave, [, col]]) => `(tip_rece.${col} = 'S' AND '${chave}' IN (${valores}))`).join(' OR ')})`,
			semValor: `(${Object.values(BANCOS).map(([, col]) => `COALESCE(tip_rece.${col}, 'N') <> 'S'`).join(' AND ')})`,
		},
		protestar: { rotulo: 'Protesta títulos', grupo: 'Cobrança bancária', tipo: 'sn', sql: sn('tip_rece.PROTESTAR') },
		negativacao_automatica: { rotulo: 'Negativação automática', grupo: 'Cobrança bancária', tipo: 'sn', sql: sn('tip_rece.NEGATIVACAO_AUTOMATICA') },

		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'tip_rece.DATA_CADASTRO' },

		// Integração com o ProJuris (aba ProJuris do desktop)
		projuris_id: { projuris: true,
			rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(TRIM(tip_rece.PROJURIS_ID), '')",
			ajuda: 'Tipo de pagamento do ProJuris (BOLETO, PIX, CARTAO, TRANSFERENCIA, DINHEIRO...). Vazio: sem vínculo.',
		},
		// XKEY Pagamentos (link de pagamento)
		link_pagamento: { xkeyPagamentos: true, rotulo: 'Gera link de pagamento', grupo: 'Integração', tipo: 'sn', sql: sn('tip_rece.INCREAZY') },
		link_formas: { xkeyPagamentos: true,
			rotulo: 'Forma do link de pagamento', grupo: 'Integração', tipo: 'lista', valorTexto: true, sql: 'tip_rece.CODIGO',
			emLista: (valores) => `(tip_rece.INCREAZY = 'S' AND (${linkCampo.FORMAS.map(([f, col]) => `(tip_rece.${col} = 'S' AND '${f}' IN (${valores}))`).join(' OR ')}))`,
			semValor: "(COALESCE(tip_rece.INCREAZY, 'N') <> 'S')",
		},
		// BB Pay (link de pagamento do Banco do Brasil)
		bbpay: { bbpay: true, rotulo: 'Gera link no BB Pay', grupo: 'Integração', tipo: 'sn', sql: sn('tip_rece.BBPAY') },
		bbpay_convenio: { bbpay: true, rotulo: 'Convênio do BB Pay', grupo: 'Integração', tipo: 'numero', sql: 'NULLIF(tip_rece.BBPAY_CONVENIO, 0)' },
		// Integração com a Nextop (monitoramento do caixa no SAX PDV)
		especie_nextop: { nextop: true,
			rotulo: 'Espécie na Nextop', grupo: 'Integração', tipo: 'lista', valorTexto: true, sql: "COALESCE(NULLIF(TRIM(tip_rece.ESPECIE_PAGAMENTO_NEXTOP), ''), '99')",
			ajuda: 'Como o pagamento aparece no monitoramento da Nextop quando o MaestriaTech PDV fecha o cupom.',
		},
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): tipo,
 * especie, juros_multa e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		especie: { rotulo: 'Espécie', grupo: 'Espécie', tipo: 'especie', padrao: true, dado: 'cobranca', ordem: false },
		juros_multa: { rotulo: 'Juros/multa', grupo: 'Encargos', tipo: 'juros_multa', padrao: true, dado: 'juros', ordem: 'juros' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'nome_filial', ordem: 'nome_filial' },
		conta: { rotulo: 'Conta movimento', grupo: 'Contas e movimento', tipo: 'texto', dado: 'nome_conta', ordem: 'nome_conta' },
		movimento_conta: { rotulo: 'Movimenta a conta', grupo: 'Contas e movimento', tipo: 'sn', dado: 'movimento_conta', ordem: false },
		dias_para_compensacao: { rotulo: 'Dias para compensação', grupo: 'Contas e movimento', tipo: 'numero', sql: 'NULLIF(tip_rece.DIAS_PARA_COMPENSACAO, 0)' },
		tipo_juros: { rotulo: 'Tipo de juros', grupo: 'Encargos', tipo: 'texto', sql: `CASE tip_rece.TIPO_JUROS ${Object.entries(TIPOS_JUROS).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} END` },
		dias_multa: { rotulo: 'Dias para a multa', grupo: 'Encargos', tipo: 'numero', sql: 'NULLIF(tip_rece.DIAS_MULTA, 0)' },
		tarifa_bancaria: { rotulo: 'Tarifa bancária', grupo: 'Encargos', tipo: 'moeda', sql: 'NULLIF(tip_rece.TARIFA_BANCARIA, 0)' },
		integracao: { rotulo: 'Integração bancária', grupo: 'Cobrança bancária', tipo: 'texto', sql: `NULLIF(${INTEGRACOES}, '')` },
		get conta_dinheiro() { return { rotulo: 'Conta do dinheiro', grupo: 'Contas e movimento', tipo: 'texto', sql: nomeConta('tip_rece.CONTA_DINHEIRO') }; },
		get conta_cartao() { return { rotulo: 'Conta do cartão', grupo: 'Contas e movimento', tipo: 'texto', sql: nomeConta('tip_rece.CONTA_CARTAO') }; },
		no_site: { rotulo: 'No site', grupo: 'Identificação', tipo: 'sn', dado: 'no_site', ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(TRIM(tip_rece.PROJURIS_ID), '')" },
		link_pagamento: { xkeyPagamentos: true, rotulo: 'Link de pagamento', grupo: 'Integração', tipo: 'texto',
			sql: `IF(tip_rece.INCREAZY = 'S', NULLIF(CONCAT_WS(', ', ${linkCampo.FORMAS.map(([, col, nome]) => `IF(tip_rece.${col} = 'S', '${nome}', NULL)`).join(', ')}), ''), NULL)` },
		bbpay: { bbpay: true, rotulo: 'BB Pay', grupo: 'Integração', tipo: 'texto',
			sql: `IF(tip_rece.BBPAY = 'S', NULLIF(CONCAT_WS(', ', ${bbpayCampo.FORMAS.map(([, col, nome]) => `IF(tip_rece.${col} = 'S', '${nome}', NULL)`).join(', ')}), ''), NULL)` },
		bbpay_convenio: { bbpay: true, rotulo: 'Convênio do BB Pay', grupo: 'Integração', tipo: 'numero', sql: "IF(tip_rece.BBPAY = 'S', NULLIF(tip_rece.BBPAY_CONVENIO, 0), NULL)" },
		especie_nextop: { nextop: true, rotulo: 'Espécie na Nextop', grupo: 'Integração', tipo: 'texto',
			sql: `CASE COALESCE(NULLIF(TRIM(tip_rece.ESPECIE_PAGAMENTO_NEXTOP), ''), '99') ${Object.entries(nextopCampo.ESPECIES).map(([v, t]) => `WHEN '${v}' THEN '${v} - ${t}'`).join(' ')} END` },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Cobrança com integração bancária', definicao: { op: 'E', itens: [{ campo: 'cobranca', operador: 'sim' }, { campo: 'integracao', operador: 'preenchido' }] } },
	{ nome: 'Sem conta movimento', definicao: { op: 'E', itens: [{ campo: 'conta', operador: 'vazio' }] } },
	{ nome: 'Com juros ou multa', definicao: { op: 'OU', itens: [{ campo: 'juros', operador: 'maior', valor: 0 }, { campo: 'multa', operador: 'maior', valor: 0 }] } },
	{ nome: 'Disponíveis no site', definicao: { op: 'E', itens: [{ campo: 'no_site', operador: 'sim' }] } },
];

/**
 * Todos os campos valem para quem consulta a tela, menos os de integração desligada: o código no ProJuris
 * (utils/projuris_campo.js), a espécie na Nextop (utils/nextop_campo.js), o link de pagamento (utils/xkey_pagamentos_campo.js) e o BB Pay (utils/bbpay_campo.js).
 */
async function permitido(req) {
	const [pj, nx, xp, bb] = await Promise.all([require('../../utils/projuris_campo').permitido(req), nextopCampo.permitido(req), linkCampo.permitido(req), bbpayCampo.permitido(req)]);
	return (chave, c) => pj(chave, c) && nx(chave, c) && xp(chave, c) && bb(chave, c);
}

/** GET /tipo_recebimento/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, contas] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
			// Contas oferecidas: só as liberadas ao usuário (Contas do colaborador; supervisor: todas)
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${FIN()}.ct_mvto WHERE TRIM(NOME) <> '' ${await contasAcesso.condicao(req, 'CODIGO')} ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, conta: contas,
			tipo_juros: Object.entries(TIPOS_JUROS).map(([valor, texto]) => ({ valor, texto })),
			integracao: Object.entries(BANCOS).map(([valor, [texto]]) => ({ valor, texto })),
			link_formas: linkCampo.FORMAS.map(([valor, , texto]) => ({ valor, texto })),
			especie_nextop: Object.entries(nextopCampo.ESPECIES).map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de tipos de recebimento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
