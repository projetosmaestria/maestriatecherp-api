const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/caixa_padrao_filtros');

/*
 * Vendas > Cadastros > Caixas padronizadas (tabela principal.caixa_padrao, script_caixa_padrao.sql): regras do
 * cadastro, sem HTTP. Cada empresa (filial) tem as suas caixas; a conferência do SAX Separação (Windows) lista as
 * ativas da empresa (ativas()) para o operador escolher a caixa de cada volume e informar só o peso.
 *   - empresa obrigatória, existente e liberada ao usuário (Liberação de filial); não muda depois do cadastro;
 *   - nome obrigatório (até 100), como digitado, sem repetir na empresa (sem diferenciar maiúsculas);
 *   - código/número opcional (até 20), sem repetir na empresa;
 *   - comprimento, largura e altura em cm, maiores que zero (inteiros ou decimais, até 2 casas);
 *   - tara (peso da caixa vazia, kg) opcional, zero ou mais (até 3 casas);
 *   - caixa já usada em volumes não é excluída (409; o caminho é inativar). Conta como uso qualquer tabela do banco
 *     principal com a coluna CAIXA_PADRAO_ID (ex.: os volumes gravados pela conferência), conferida a cada exclusão.
 * Registro de empresa não liberada ao usuário responde como não encontrado.
 */

const TAMANHOS = { nome: 100, codigo: 20 };
const MEDIDA_MAXIMA = 99999999.99;
const COLUNA_USO = 'CAIXA_PADRAO_ID';

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroCaixaPadrao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => principal.query(sql, { replacements });
const idReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const agora = () => {
	const d = new Date();
	const n = (v) => String(v).padStart(2, '0');
	return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())} ${n(d.getHours())}:${n(d.getMinutes())}:${n(d.getSeconds())}`;
};

/** Número digitado (aceita vírgula decimal e ponto de milhar no formato brasileiro); null se vazio, NaN se inválido. */
function numero(valor) {
	if (valor === null || valor === undefined) return null;
	if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
	let t = String(valor).trim();
	if (!t) return null;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

const casas = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Volume em litros (cm³ / 1000). */
const litros = (c, l, a) => casas((Number(c) * Number(l) * Number(a)) / 1000, 3);

/** Medidas como aparecem na tela: 253 × 41 × 55 cm. */
function medidas(c, l, a) {
	const f = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
	return `${f(c)} × ${f(l)} × ${f(a)} cm`;
}

/**
 * Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco.
 * Textos ficam como digitados (só espaços repetidos são tirados).
 */
function lerDados(corpo = {}) {
	const problemas = [];
	const dados = {
		empresa_id: parseInt(corpo.empresa_id, 10) || 0,
		codigo: texto(corpo.codigo),
		nome: texto(corpo.nome),
		ativo: String(corpo.ativo ?? 'S').trim().toUpperCase() === 'N' ? 'N' : 'S',
	};
	if (!dados.empresa_id) problemas.push('Informe a empresa.');
	if (!dados.nome) problemas.push('Informe o nome ou modelo da caixa.');
	if (dados.nome.length > TAMANHOS.nome) problemas.push(`O nome deve ter até ${TAMANHOS.nome} caracteres.`);
	if (dados.codigo.length > TAMANHOS.codigo) problemas.push(`O código deve ter até ${TAMANHOS.codigo} caracteres.`);

	const ROTULOS = { comprimento: 'o comprimento', largura: 'a largura', altura: 'a altura' };
	for (const [campo, rotulo] of Object.entries(ROTULOS)) {
		const v = numero(corpo[campo]);
		if (v === null) problemas.push(`Informe ${rotulo} (cm).`);
		else if (Number.isNaN(v) || v <= 0 || v > MEDIDA_MAXIMA) problemas.push(`${rotulo[0].toUpperCase()}${rotulo.slice(1)} deve ser um número maior que zero (cm).`);
		dados[campo] = Number.isFinite(v) ? casas(v, 2) : 0;
	}
	const tara = numero(corpo.tara);
	if (tara !== null && (Number.isNaN(tara) || tara < 0 || tara > MEDIDA_MAXIMA)) problemas.push('O peso da caixa vazia deve ser zero ou mais (kg).');
	dados.tara = Number.isFinite(tara) ? casas(tara, 3) : null;
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroCaixaPadrao('invalido') com a lista completa. */
async function validar(corpo, req, idAtual = 0) {
	const { dados, problemas } = lerDados(corpo || {});
	let empresaOk = false;
	if (dados.empresa_id) {
		const [empresa] = await consultar(`SELECT FILIAL FROM ${P()}_principal.empresas WHERE FILIAL = :e`, { e: dados.empresa_id });
		if (!empresa) problemas.push(`Empresa ${dados.empresa_id} não encontrada.`);
		else if (!await filiais.liberada(req, dados.empresa_id)) problemas.push(`A empresa ${dados.empresa_id} não está liberada para você (Colaboradores > Liberação de filial).`);
		else empresaOk = true;
	}
	// Repetidos na mesma empresa (sem diferenciar maiúsculas), junto com os demais problemas
	if (empresaOk && dados.nome) {
		const [repetida] = await consultar(`SELECT id, nome FROM ${P()}_principal.caixa_padrao
			WHERE empresa_id = :e AND UPPER(TRIM(nome)) = UPPER(:nome) AND id <> :id LIMIT 1`, { e: dados.empresa_id, nome: dados.nome, id: idAtual });
		if (repetida) problemas.push(`Já existe a caixa "${repetida.nome}" nesta empresa (código ${helper.verificarCodificarPk(repetida.id)}).`);
		if (dados.codigo) {
			const [mesmoCodigo] = await consultar(`SELECT id, nome FROM ${P()}_principal.caixa_padrao
				WHERE empresa_id = :e AND UPPER(TRIM(codigo)) = UPPER(:codigo) AND id <> :id LIMIT 1`, { e: dados.empresa_id, codigo: dados.codigo, id: idAtual });
			if (mesmoCodigo) problemas.push(`O código "${dados.codigo}" já é da caixa "${mesmoCodigo.nome}" nesta empresa.`);
		}
	}
	if (problemas.length) throw new ErroCaixaPadrao('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

const SELECT = () => `
	SELECT cp.id, cp.empresa_id, TRIM(IFNULL(e.NOME_REDUZ, '')) empresa_nome, IFNULL(cp.codigo, '') codigo, cp.nome,
	       cp.comprimento, cp.largura, cp.altura, cp.tara, cp.ativo,
	       DATE_FORMAT(cp.data_cadastro, '%Y-%m-%d %H:%i:%s') data_cadastro, DATE_FORMAT(cp.data_alteracao, '%Y-%m-%d %H:%i:%s') data_alteracao`;
const FROM = () => `
	  FROM ${P()}_principal.caixa_padrao cp
	  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = cp.empresa_id`;

/** Linha no formato da tela e do log (números como número, id codificado, medidas e volume calculados). */
function formatar(l) {
	const c = Number(l.comprimento); const lg = Number(l.largura); const a = Number(l.altura);
	return {
		...l,
		id: helper.verificarCodificarPk(l.id),
		empresa_nome: l.empresa_nome ? `${l.empresa_id} - ${l.empresa_nome}` : `Empresa ${l.empresa_id}`,
		comprimento: c, largura: lg, altura: a,
		tara: l.tara === null || l.tara === undefined ? null : Number(l.tara),
		medidas: medidas(c, lg, a),
		volume_litros: litros(c, lg, a),
	};
}

/** Registro (null se não existe ou é de empresa não liberada ao usuário). */
async function ler(id, req) {
	const [linha] = await consultar(`${SELECT()} ${FROM()} WHERE cp.id = :id`, { id: idReal(id) });
	if (!linha || !await filiais.liberada(req, linha.empresa_id)) return null;
	return formatar(linha);
}

async function lerOuFalhar(id, req) {
	const caixa = await ler(id, req);
	if (!caixa) throw new ErroCaixaPadrao('nao_encontrado', `Caixa padronizada ${id} não encontrada.`);
	return caixa;
}

const ORDENACOES = {
	id: 'cp.id', codigo: 'cp.codigo', nome: 'cp.nome', empresa: 'cp.empresa_id', comprimento: 'cp.comprimento',
	largura: 'cp.largura', altura: 'cp.altura', tara: 'cp.tara', ativo: 'cp.ativo', data_cadastro: 'cp.data_cadastro',
	data_alteracao: 'cp.data_alteracao', volume: '(cp.comprimento * cp.largura * cp.altura)',
};

/**
 * Listagem: busca (palavras no nome ou no código, ou o número), empresa, ativo (S, N ou vazio = todas),
 * filtro avançado, colunas, ordem e página. Só empresas liberadas ao usuário.
 */
async function listar(q, { permitido, req }) {
	const where = ['1 = 1'];
	const repl = {};
	where.push(`1 = 1${await filiais.condicao(req, 'cp.empresa_id')}`);

	const palavras = texto(q.texto).split(' ').filter(Boolean).slice(0, 10);
	palavras.forEach((p, i) => {
		repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		where.push(`(cp.nome LIKE :p${i} OR IFNULL(cp.codigo, '') LIKE :p${i}${palavras.length === 1 && /^\d{1,9}$/.test(p) ? ' OR cp.id = :pid' : ''})`);
		if (palavras.length === 1 && /^\d{1,9}$/.test(p)) repl.pid = idReal(p);
	});
	const empresa = parseInt(q.empresa ?? q.empresa_id, 10);
	if (empresa > 0) { repl.empresa = empresa; where.push('cp.empresa_id = :empresa'); }
	const ativo = String(q.ativo ?? '').trim().toUpperCase();
	if (ativo === 'S' || ativo === 'N') { repl.ativo = ativo; where.push('cp.ativo = :ativo'); }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCaixaPadrao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: Number(total) };

	const catalogo = filtros.colunas();
	const escolhidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];
	let ordem = 'cp.nome ASC, cp.id ASC';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const extra = pedida && colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo);
		if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, cp.nome ASC, cp.id ASC`;
		else if (extra) ordem = `${extra} ${direcao}, cp.nome ASC, cp.id ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }

	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const paginacao = limite > 0 ? ` LIMIT ${Math.min(limite, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`${SELECT()}${colunasGrid.selectExtra(catalogo, escolhidas)} ${FROM()} WHERE ${condicao} ORDER BY ${ordem}${paginacao}`, repl);
	return { total: Number(total), colunas: escolhidas, data: linhas.map(formatar) };
}

async function incluir(corpo, req) {
	const dados = await validar(corpo, req);
	const quando = agora();
	const [id] = await principal.query(`INSERT INTO ${P()}_principal.caixa_padrao
		(empresa_id, codigo, nome, comprimento, largura, altura, tara, ativo, data_cadastro, data_alteracao)
		VALUES (:empresa_id, NULLIF(:codigo, ''), :nome, :comprimento, :largura, :altura, :tara, :ativo, :quando, :quando)`,
	{ replacements: { ...dados, quando }, type: QueryTypes.INSERT });
	return lerOuFalhar(id, req);
}

/** Devolve { antes, depois } para o log. A empresa não muda depois do cadastro. */
async function alterar(id, corpo, req) {
	const codigo = idReal(id);
	const antes = await lerOuFalhar(codigo, req);
	const dados = await validar({ ...corpo, empresa_id: antes.empresa_id }, req, codigo);
	await executar(`UPDATE ${P()}_principal.caixa_padrao SET codigo = NULLIF(:codigo, ''), nome = :nome, comprimento = :comprimento,
		largura = :largura, altura = :altura, tara = :tara, ativo = :ativo, data_alteracao = :quando WHERE id = :id`,
	{ ...dados, quando: agora(), id: codigo });
	return { antes, depois: await ler(codigo, req) };
}

/**
 * Usos de cada caixa: Map id -> ['3 volumes']. Conta como uso toda tabela do banco
 * principal com a coluna CAIXA_PADRAO_ID (os volumes da conferência passam a gravá-la); sem nenhuma, não há uso.
 */
async function usos(ids) {
	const tabelas = await consultar(`SELECT TABLE_NAME tabela FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND COLUMN_NAME = :coluna AND TABLE_NAME <> 'caixa_padrao'`, { banco: `${P()}_principal`, coluna: COLUNA_USO });
	const quantidades = new Map();
	for (const { tabela } of tabelas) {
		const linhas = await consultar(`SELECT ${COLUNA_USO} id, COUNT(*) qtd FROM ${P()}_principal.\`${tabela}\`
			WHERE ${COLUNA_USO} IN (:ids) GROUP BY ${COLUNA_USO}`, { ids });
		for (const l of linhas) quantidades.set(Number(l.id), (quantidades.get(Number(l.id)) || 0) + Number(l.qtd));
	}
	return new Map([...quantidades].map(([id, qtd]) => [id, [`${qtd.toLocaleString('pt-BR')} ${qtd === 1 ? 'volume' : 'volumes'}`]]));
}

/**
 * Exclui as caixas informadas, tudo ou nada: se alguma não existir (ou for de empresa não liberada) ou já tiver
 * sido usada em volumes, nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(idsTexto, req) {
	const ids = [...new Set(String(idsTexto).split(',').map(idReal).filter((c) => c > 0))];
	if (!ids.length) throw new ErroCaixaPadrao('invalido', 'Informe as caixas a excluir.');

	const registros = (await Promise.all(ids.map((id) => ler(id, req)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => idReal(r.id)));
	const faltando = ids.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroCaixaPadrao('nao_encontrado', `Caixa(s) padronizada(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(ids);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(idReal(r.id)))
			.map((r) => ({ codigo: r.id, nome: r.nome, usos: emUso.get(idReal(r.id)) }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroCaixaPadrao('em_uso', `Nenhuma caixa foi excluída. Já usadas em volumes: ${lista}. Inative as caixas que não devem mais ser usadas.`, { bloqueados });
	}
	await executar(`DELETE FROM ${P()}_principal.caixa_padrao WHERE id IN (:ids)`, { ids });
	return registros;
}

/**
 * Caixas ativas da empresa, para escolher a caixa do volume (SAX Separação). Empresa não liberada ao usuário: lista vazia.
 * Ordem: código (numérico quando for número), depois nome.
 */
async function ativas(empresaId, req) {
	const empresa = parseInt(empresaId, 10) || 0;
	if (!empresa) throw new ErroCaixaPadrao('invalido', 'Informe a empresa (empresa=<filial>).', { erros: ['Informe a empresa.'] });
	if (!await filiais.liberada(req, empresa)) return [];
	const linhas = await consultar(`SELECT cp.id, cp.empresa_id, IFNULL(cp.codigo, '') codigo, cp.nome, cp.comprimento, cp.largura, cp.altura, cp.tara
		FROM ${P()}_principal.caixa_padrao cp
		WHERE cp.empresa_id = :empresa AND cp.ativo = 'S'
		ORDER BY cp.codigo IS NULL, cp.codigo + 0 = 0, cp.codigo + 0, cp.codigo, cp.nome`, { empresa });
	return linhas.map((l) => {
		const c = Number(l.comprimento); const lg = Number(l.largura); const a = Number(l.altura);
		return {
			id: helper.verificarCodificarPk(l.id), empresa_id: l.empresa_id, codigo: l.codigo, nome: l.nome,
			comprimento: c, largura: lg, altura: a, tara: l.tara === null ? null : Number(l.tara),
			volume_litros: litros(c, lg, a),
			descricao: `${l.codigo && !l.nome.toLowerCase().includes(l.codigo.toLowerCase()) ? `${l.codigo} - ` : ''}${l.nome} (${medidas(c, lg, a)})`,
		};
	});
}

module.exports = { ErroCaixaPadrao, numero, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir, ativas, medidas, litros };
