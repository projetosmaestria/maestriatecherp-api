const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const banco = require('../../services/vendas/ocoren/banco');
const codigos = require('../../services/vendas/ocoren/codigos');
const { SITUACOES } = require('../../services/vendas/ocoren/importacao');

/*
 * Filtro avançado e colunas da grid de Vendas > Ocorrências de entrega (controllers/vendas/ocorrencia_entrega.js).
 * A listagem é SQL sobre principal.ocorrencia_entrega (apelido "oe") com o arquivo (a), empresa (e), nota (n),
 * série da nota (sn), pedido (o), cliente (c), transportadora (t), vendedor (v), quem importou (u) e o rastreio da nota (r).
 * A série é a da nota vinculada (a que a grid mostra); sem nota, a que veio no arquivo.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na tabela.
 */

const P = () => bancoEmpresa.prefixo();
const dataRastreio = (campo) => `IF(r.${campo} IS NULL OR r.${campo} < '1900-01-01', NULL, r.${campo})`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Ocorrência
		data_hora: { rotulo: 'Data da ocorrência', grupo: 'Ocorrência', tipo: 'data', sql: 'DATE(oe.DATA_HORA)' },
		codigo: { rotulo: 'Código da ocorrência', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'oe.CODIGO' },
		efeito: { rotulo: 'Efeito', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'oe.EFEITO' },
		situacao: { rotulo: 'Situação do vínculo', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'oe.SITUACAO' },
		texto_livre: { rotulo: 'Texto da transportadora', grupo: 'Ocorrência', tipo: 'texto', sql: 'oe.TEXTO_LIVRE' },
		codigo_observacao: { rotulo: 'Observação (devolução/aceite)', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'oe.CODIGO_OBSERVACAO' },
		ct_numero: { rotulo: 'Número do conhecimento (CT-e)', grupo: 'Ocorrência', tipo: 'texto', sql: 'oe.CT_NUMERO' },
		com_redespacho: { rotulo: 'Tem redespacho', grupo: 'Ocorrência', tipo: 'sn', sql: "IF(oe.REDESPACHO_CNPJ <> '', 'S', 'N')" },
		// Nota e pedido
		numero_nf: { rotulo: 'Número da nota', grupo: 'Nota e pedido', tipo: 'numero', sql: 'oe.NUMERO_NF' },
		serie: { rotulo: 'Série da nota', grupo: 'Nota e pedido', tipo: 'texto', sql: "COALESCE(NULLIF(TRIM(sn.SERIE), ''), oe.SERIE)" },
		empresa: { rotulo: 'Empresa', grupo: 'Nota e pedido', tipo: 'lista', sql: 'oe.FILIAL' },
		pedido: { rotulo: 'Pedido', grupo: 'Nota e pedido', tipo: 'numero', sql: 'oe.PEDIDO_ID' },
		cliente: { rotulo: 'Cliente', grupo: 'Nota e pedido', tipo: 'texto', sql: 'c.NOME' },
		vendedor: { rotulo: 'Vendedor do pedido', grupo: 'Nota e pedido', tipo: 'texto', sql: 'v.NOME' },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Nota e pedido', tipo: 'data', sql: `DATE(${dataRastreio('DATA_PREVISAO_ENTREGA')})` },
		entrega: { rotulo: 'Data da entrega', grupo: 'Nota e pedido', tipo: 'data', sql: `DATE(${dataRastreio('DATA_ENTREGA')})` },
		coleta: { rotulo: 'Data da coleta', grupo: 'Nota e pedido', tipo: 'data', sql: `DATE(${dataRastreio('DATA_COLETA')})` },
		entregue: { rotulo: 'Nota entregue', grupo: 'Nota e pedido', tipo: 'sn', sql: `IF(${dataRastreio('DATA_ENTREGA')} IS NULL, 'N', 'S')` },
		// Transportadora e arquivo
		transportadora: { rotulo: 'Transportadora', grupo: 'Transportadora e arquivo', tipo: 'texto', sql: "COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), t.RAZAO_SOCIAL, '')" },
		transportadora_cnpj: { rotulo: 'CNPJ da transportadora', grupo: 'Transportadora e arquivo', tipo: 'texto', sql: 'oe.TRANSPORTADORA_CNPJ' },
		arquivo: { rotulo: 'Nº do arquivo importado', grupo: 'Transportadora e arquivo', tipo: 'numero', sql: 'oe.ARQUIVO_ID' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Transportadora e arquivo', tipo: 'texto', sql: 'a.NOME_ARQUIVO' },
		importado_em: { rotulo: 'Data da importação', grupo: 'Transportadora e arquivo', tipo: 'data', sql: 'DATE(a.IMPORTADO_EM)' },
		layout: { rotulo: 'Layout do arquivo', grupo: 'Transportadora e arquivo', tipo: 'lista', valorTexto: true, sql: 'a.LAYOUT' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): datahora, ocorrencia, nota, situacao.
 * Todas vêm na listagem base (dado); `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		data_hora: { rotulo: 'Data/hora', grupo: 'Ocorrência', tipo: 'datahora', padrao: true, dado: 'data_hora', ordem: 'data_hora' },
		ocorrencia: { rotulo: 'Ocorrência', grupo: 'Ocorrência', tipo: 'ocorrencia', fixa: true, padrao: true, dado: 'descricao', ordem: 'codigo' },
		nota: { rotulo: 'Nota / série', grupo: 'Nota e pedido', tipo: 'nota', padrao: true, dado: 'numero_nf', ordem: 'numero_nf' },
		cliente: { rotulo: 'Cliente', grupo: 'Nota e pedido', tipo: 'texto', padrao: true, dado: 'cliente_nome', ordem: 'cliente_nome' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Transportadora e arquivo', tipo: 'texto', padrao: true, dado: 'transportadora_nome', ordem: 'transportadora_nome' },
		situacao: { rotulo: 'Situação', grupo: 'Ocorrência', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		empresa: { rotulo: 'Empresa', grupo: 'Nota e pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		pedido: { rotulo: 'Pedido', grupo: 'Nota e pedido', tipo: 'numero', dado: 'pedido_id', ordem: 'pedido_id' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Nota e pedido', tipo: 'texto', dado: 'vendedor_nome', ordem: 'vendedor_nome' },
		efeito: { rotulo: 'Efeito', grupo: 'Ocorrência', tipo: 'texto', dado: 'efeito_texto', ordem: 'efeito' },
		texto_livre: { rotulo: 'Texto da transportadora', grupo: 'Ocorrência', tipo: 'texto', dado: 'texto_livre', ordem: 'texto_livre' },
		observacao: { rotulo: 'Observação', grupo: 'Ocorrência', tipo: 'texto', dado: 'observacao_texto', ordem: 'codigo_observacao' },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Nota e pedido', tipo: 'datahora', dado: 'previsao', ordem: 'previsao' },
		coleta: { rotulo: 'Coleta', grupo: 'Nota e pedido', tipo: 'datahora', dado: 'coleta', ordem: 'coleta' },
		entrega: { rotulo: 'Entrega', grupo: 'Nota e pedido', tipo: 'datahora', dado: 'entrega', ordem: 'entrega' },
		conhecimento: { rotulo: 'Conhecimento (CT-e)', grupo: 'Ocorrência', tipo: 'texto', dado: 'ct_numero', ordem: 'ct_numero' },
		mensagem: { rotulo: 'Aviso / motivo da pendência', grupo: 'Ocorrência', tipo: 'texto', dado: 'mensagem', ordem: false },
		arquivo: { rotulo: 'Arquivo', grupo: 'Transportadora e arquivo', tipo: 'texto', dado: 'nome_arquivo', ordem: 'arquivo_id' },
		importado_em: { rotulo: 'Importado em', grupo: 'Transportadora e arquivo', tipo: 'datahora', dado: 'importado_em', ordem: 'importado_em' },
		usuario: { rotulo: 'Importado por', grupo: 'Transportadora e arquivo', tipo: 'texto', dado: 'usuario_nome', ordem: 'usuario_nome' },
	};
}

const ATALHOS = [
	{ nome: 'Pendentes de vínculo', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['N', 'M', 'E'] }] } },
	{ nome: 'Ocorrências com problema', definicao: { op: 'E', itens: [{ campo: 'efeito', operador: 'em', valor: ['PROBLEMA'] }] } },
	{ nome: 'Devoluções e recusas', definicao: { op: 'E', itens: [{ campo: 'codigo_observacao', operador: 'em', valor: ['01', '02', '04', '05'] }] } },
	{ nome: 'Notas ainda não entregues', definicao: { op: 'E', itens: [{ campo: 'entregue', operador: 'nao' }, { campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com redespacho', definicao: { op: 'E', itens: [{ campo: 'com_redespacho', operador: 'sim' }] } },
];

async function permitido() {
	return () => true;
}

/** Opções das listas. */
async function opcoes(req) {
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await banco.consultar(`SELECT e.FILIAL valor, e.NOME_REDUZ nome FROM ${P()}_principal.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`).catch(() => []);
	return {
		codigo: codigos.padroes().map((c) => ({ valor: c.codigo, texto: `${c.codigo} - ${c.descricao}` })),
		efeito: Object.entries(codigos.EFEITOS).map(([valor, texto]) => ({ valor, texto })),
		situacao: Object.entries(SITUACOES).filter(([v]) => ['A', 'N', 'M', 'E'].includes(v)).map(([valor, texto]) => ({ valor, texto })),
		codigo_observacao: Object.entries(codigos.OBSERVACOES).map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
		empresa: empresas.map((e) => ({ valor: e.valor, texto: `${e.valor} - ${String(e.nome || '').trim()}` })),
		layout: [{ valor: '3.1', texto: 'OCOREN 3.1' }, { valor: '5.0', texto: 'OCOREN 5.0' }],
	};
}

/** GET /ocorrencias_entrega/filtros — campos, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ocorrências de entrega:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, opcoes };
