const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Redes e bandeiras de cartão
 * (services/financeiro/cartao_bandeira.js, SQL sobre ct_cartao_bandeira "b" com LEFT JOIN ct_cartao_rede "r").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Tipos de bandeira do desktop (uCartaoBandeiraUtils.pas)
const TIPOS = { '01': 'Débito', '02': 'Crédito', '03': 'Voucher', '06': 'PIX/QR Code' };

// Cartões das contas movimento com a bandeira (o service troca por 0 quando ct_cartao não tem BANDEIRA_ID)
const CARTOES = '(SELECT COUNT(*) FROM ct_cartao k WHERE k.BANDEIRA_ID = b.ID)';

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Bandeira', grupo: 'Bandeira', tipo: 'texto', sql: 'b.NOME' },
		tipo: { rotulo: 'Tipo', grupo: 'Bandeira', tipo: 'lista', valorTexto: true, sql: 'b.TIPO' },
		rede: { rotulo: 'Rede', grupo: 'Rede', tipo: 'lista', sql: 'b.REDE_ID', semValor: '(b.REDE_ID = 0)' },
		sem_rede: { rotulo: 'Sem rede (vínculo só pela bandeira)', grupo: 'Rede', tipo: 'sn', sql: "IF(b.REDE_ID = 0, 'S', 'N')" },
		cartoes: { rotulo: 'Cartões vinculados', grupo: 'Uso', tipo: 'numero', sql: CARTOES },
		codigo: { rotulo: 'Código', grupo: 'Bandeira', tipo: 'numero', sql: 'b.ID' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, bandeira (nome com o tipo), rede, tipo_cartao e contagem. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Bandeira', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Bandeira', grupo: 'Bandeira', tipo: 'bandeira', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		rede: { rotulo: 'Rede', grupo: 'Rede', tipo: 'rede', padrao: true, dado: 'rede', ordem: 'rede' },
		tipo: { rotulo: 'Tipo', grupo: 'Bandeira', tipo: 'tipo_cartao', padrao: true, dado: 'tipo_descricao', ordem: 'tipo' },
		cartoes: { rotulo: 'Cartões', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'cartoes', ordem: 'cartoes' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem rede (vínculo só pela bandeira)', definicao: { op: 'E', itens: [{ campo: 'sem_rede', operador: 'sim' }] } },
	{ nome: 'Usadas em cartões das contas', definicao: { op: 'E', itens: [{ campo: 'cartoes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem uso em cartões', definicao: { op: 'E', itens: [{ campo: 'cartoes', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /cartao_bandeira/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const redes = await financeiro.query("SELECT ID valor, NOME texto FROM ct_cartao_rede ORDER BY NOME", { type: QueryTypes.SELECT }).catch(() => []);
		const opcoes = {
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
			rede: redes.map((r) => ({ valor: String(r.valor), texto: r.texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de bandeiras de cartão:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { TIPOS, CARTOES, campos, colunas, permitido, catalogo };
