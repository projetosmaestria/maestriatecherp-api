const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Vendas > Cadastros > Caixas padronizadas (services/vendas/caixa_padrao.js).
 * A listagem é SQL sobre principal.caixa_padrao (apelido "cp") com a empresa (e).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const VOLUME = '(cp.comprimento * cp.largura * cp.altura / 1000)';

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome / modelo', grupo: 'Identificação', tipo: 'texto', sql: 'cp.nome' },
		codigo: { rotulo: 'Código / número', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(cp.codigo, '')" },
		id: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'cp.id' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'cp.empresa_id' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: 'cp.ativo' },
		comprimento: { rotulo: 'Comprimento (cm)', grupo: 'Medidas', tipo: 'numero', sql: 'cp.comprimento' },
		largura: { rotulo: 'Largura (cm)', grupo: 'Medidas', tipo: 'numero', sql: 'cp.largura' },
		altura: { rotulo: 'Altura (cm)', grupo: 'Medidas', tipo: 'numero', sql: 'cp.altura' },
		volume: { rotulo: 'Volume (litros)', grupo: 'Medidas', tipo: 'numero', sql: VOLUME, ajuda: 'Comprimento × largura × altura ÷ 1.000.' },
		maior_lado: { rotulo: 'Maior lado (cm)', grupo: 'Medidas', tipo: 'numero', sql: 'GREATEST(cp.comprimento, cp.largura, cp.altura)' },
		tara: { rotulo: 'Peso da caixa vazia (kg)', grupo: 'Medidas', tipo: 'numero', sql: 'IFNULL(cp.tara, 0)' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'DATE(cp.data_cadastro)' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'DATE(cp.data_alteracao)' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): caixa (nome com o código), medidas (C × L × A) e
 * situacao (selo ativa/inativa). Todas vêm na listagem base (dado); `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		nome: { rotulo: 'Caixa', grupo: 'Identificação', tipo: 'caixa', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		medidas: { rotulo: 'Medidas (C × L × A)', grupo: 'Medidas', tipo: 'medidas', padrao: true, dado: 'medidas', ordem: 'volume' },
		volume_litros: { rotulo: 'Volume (L)', grupo: 'Medidas', tipo: 'quantidade', padrao: true, dado: 'volume_litros', ordem: 'volume' },
		tara: { rotulo: 'Peso vazia (kg)', grupo: 'Medidas', tipo: 'quantidade', padrao: true, dado: 'tara', ordem: 'tara' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		codigo: { rotulo: 'Código / número', grupo: 'Identificação', tipo: 'texto', dado: 'codigo', ordem: 'codigo' },
		id: { rotulo: 'Cód. interno', grupo: 'Identificação', tipo: 'numero', dado: 'id', ordem: 'id' },
		comprimento: { rotulo: 'Comprimento (cm)', grupo: 'Medidas', tipo: 'quantidade', dado: 'comprimento', ordem: 'comprimento' },
		largura: { rotulo: 'Largura (cm)', grupo: 'Medidas', tipo: 'quantidade', dado: 'largura', ordem: 'largura' },
		altura: { rotulo: 'Altura (cm)', grupo: 'Medidas', tipo: 'quantidade', dado: 'altura', ordem: 'altura' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Caixas inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Sem peso da caixa vazia', definicao: { op: 'E', itens: [{ campo: 'tara', operador: 'igual', valor: 0 }] } },
	{ nome: 'Volume acima de 100 litros', definicao: { op: 'E', itens: [{ campo: 'volume', operador: 'maior', valor: 100 }] } },
	{ nome: 'Lado maior que 1 metro', definicao: { op: 'E', itens: [{ campo: 'maior_lado', operador: 'maior', valor: 100 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: empresas liberadas ao usuário. */
async function opcoes(req) {
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await principal.query(`SELECT e.FILIAL valor, e.NOME_REDUZ nome FROM ${bancoEmpresa.prefixo()}_principal.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`,
		{ type: QueryTypes.SELECT }).catch(() => []);
	return { empresa: empresas.map((e) => ({ valor: e.valor, texto: `${e.valor} - ${String(e.nome || '').trim()}` })) };
}

/** GET /caixa_padrao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das caixas padronizadas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, opcoes };
