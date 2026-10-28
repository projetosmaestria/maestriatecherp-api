const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { referenciaBloqueada } = require('../../utils/usos');

/*
 * Características de grade (carac_grade) e seus valores (itens_carac): ex.: COR com AZUL, VERDE;
 * TAMANHO com P, M, G. As variações das grades gravam o texto do valor em itens_grade.VALOR.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > Grades > 057 - Características
const PERMISSAO = { novo: '057.02', alterar: '057.03', excluir: '057.04' };
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; Grades &gt; 057 - Características';
const LOG = { tabela: 'carac_grade', entidade: 'Característica de grade', rotulos: { descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', ordem: 'Ordem', valores: 'Valores' } };
const ORDENACOES = { codigo: 'c.CODIGO', descricao: 'c.DESCRICAO', ordem: 'c.ORDEM', qtd_valores: 'qtd_valores', qtd_grades: 'qtd_grades' };

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} características de grade.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const SELECT = `
	SELECT c.CODIGO codigo, c.DESCRICAO descricao, c.DESCRICAO_REDUZIDA descricao_reduzida, c.ORDEM ordem,
		(SELECT COUNT(*) FROM itens_carac i WHERE i.CARAC = c.CODIGO) qtd_valores,
		(SELECT COUNT(DISTINCT g.GRADE) FROM itens_grade g WHERE g.CARAC = c.CODIGO) qtd_grades
	FROM carac_grade c`;

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];
		const repl = {};
		const busca = texto(q.texto);
		if (busca) {
			repl.texto = `%${busca}%`;
			where.push(`(c.DESCRICAO LIKE :texto OR c.DESCRICAO_REDUZIDA LIKE :texto OR EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = c.CODIGO AND i.VALOR LIKE :texto)${/^\d+$/.test(busca) ? ' OR c.CODIGO = :codigo' : ''})`);
			if (/^\d+$/.test(busca)) repl.codigo = Number(helper.verificarDecodificarPk(busca));
		}
		if (q.id) {
			repl.ids = String(q.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0);
			where.push('c.CODIGO IN (:ids)');
		}
		const sqlWhere = where.length ? ' WHERE ' + where.join(' AND ') : '';
		let order = 'c.DESCRICAO ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENACOES[pedida.campo]) order = `${ORDENACOES[pedida.campo]} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, c.CODIGO`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			limite = ' LIMIT :limit OFFSET :offset';
			repl.limit = limit;
			repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM carac_grade c${sqlWhere}`, repl);
		const data = await consultar(`${SELECT}${sqlWhere} ORDER BY ${order}${limite}`, repl);
		// Valores de cada característica (para a montagem das variações da grade)
		if (data.length && q.valores === 'S') {
			const valores = await consultar('SELECT CODIGO codigo, CARAC carac, ITEM item, VALOR valor, VALOR_REDUZIDO valor_reduzido FROM itens_carac WHERE CARAC IN (:ids) ORDER BY ITEM', { ids: data.map((c) => c.codigo) });
			data.forEach((c) => { c.valores = valores.filter((v) => v.carac === c.codigo); });
		}
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

async function ler(codigo, transaction) {
	const [carac] = await consultar(`${SELECT} WHERE c.CODIGO = :codigo`, { codigo }, transaction);
	if (!carac) return null;
	carac.valores = await consultar(`
		SELECT i.CODIGO codigo, i.ITEM item, i.VALOR valor, i.VALOR_REDUZIDO valor_reduzido,
			(SELECT COUNT(*) FROM itens_grade g WHERE g.CARAC = i.CARAC AND g.VALOR = i.VALOR) qtd_produtos
		FROM itens_carac i WHERE i.CARAC = :codigo ORDER BY i.ITEM`, { codigo }, transaction);
	return carac;
}

module.exports.read = async function (req, res) {
	try {
		const carac = await ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!carac) return res.status(404).json({ message: 'Característica não encontrada.' });
		res.json(carac);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

async function montar(body, codigoAtual) {
	const problemas = [];
	const dados = {
		descricao: texto(body.descricao),
		descricao_reduzida: texto(body.descricao_reduzida),
		ordem: body.ordem === '' || body.ordem === null || body.ordem === undefined ? null : Number(body.ordem),
	};
	if (!dados.descricao) problemas.push('Informe a descrição');
	else if (dados.descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		const [outra] = await consultar('SELECT CODIGO codigo FROM carac_grade WHERE DESCRICAO = :descricao AND CODIGO <> :codigo', { descricao: dados.descricao, codigo: codigoAtual || 0 });
		if (outra) problemas.push('Já existe uma característica com esta descrição');
	}
	if (dados.descricao_reduzida.length > 50) problemas.push('A descrição reduzida deve ter até 50 caracteres');
	if (dados.ordem !== null && (!Number.isInteger(dados.ordem) || dados.ordem < 0)) problemas.push('Ordem: informe um número inteiro');

	const valores = (Array.isArray(body.valores) ? body.valores : []).map((v) => ({
		codigo: Number(v.codigo) || 0,
		valor: texto(v.valor),
		valor_reduzido: texto(v.valor_reduzido),
	}));
	if (!valores.length) problemas.push('Informe ao menos um valor');
	valores.forEach((v, i) => {
		if (!v.valor) problemas.push(`Valor ${i + 1}: informe o texto`);
		// itens_grade.VALOR guarda até 40 caracteres
		else if (v.valor.length > 40) problemas.push(`Valor ${v.valor}: até 40 caracteres`);
		if (v.valor_reduzido.length > 100) problemas.push(`Valor ${v.valor}: valor reduzido com até 100 caracteres`);
	});
	// Repetição sem diferenciar maiúsculas de minúsculas (a coluna também não diferencia)
	const repetidos = valores.map((v) => v.valor.toUpperCase()).filter((v, i, todos) => v && todos.indexOf(v) !== i);
	if (repetidos.length) problemas.push(`Valor repetido: ${[...new Set(repetidos)].join(', ')}`);
	return { dados, valores, problemas };
}

/** Grava os valores na ordem da tela; renomear um valor em uso atualiza as variações das grades. */
async function gravarValores(carac, valores, transaction) {
	const atuais = await consultar('SELECT CODIGO codigo, VALOR valor FROM itens_carac WHERE CARAC = :carac', { carac }, transaction);
	const mantidos = new Set(valores.map((v) => v.codigo).filter(Boolean));
	for (const r of atuais.filter((a) => !mantidos.has(a.codigo))) {
		const [uso] = await consultar('SELECT COUNT(*) qtd FROM itens_grade WHERE CARAC = :carac AND VALOR = :valor', { carac, valor: r.valor }, transaction);
		if (Number(uso.qtd)) throw { status: 409, message: `O valor ${r.valor} é usado em ${uso.qtd} variação(ões) de grade e não pode ser removido.` };
		await executar('DELETE FROM itens_carac WHERE CODIGO = :id', { id: r.codigo }, transaction);
	}
	// Itens temporários para evitar choque com a chave única (CARAC, ITEM) ao reordenar
	await executar('UPDATE itens_carac SET ITEM = ITEM + 100000 WHERE CARAC = :carac', { carac }, transaction);
	for (const [i, v] of valores.entries()) {
		const anterior = atuais.find((a) => a.codigo === v.codigo);
		if (anterior) {
			await executar('UPDATE itens_carac SET ITEM = :item, VALOR = :valor, VALOR_REDUZIDO = :valor_reduzido WHERE CODIGO = :codigo', { ...v, item: i + 1 }, transaction);
			if (anterior.valor !== v.valor) await executar('UPDATE itens_grade SET VALOR = :novo WHERE CARAC = :carac AND VALOR = :antigo', { novo: v.valor, antigo: anterior.valor, carac }, transaction);
		} else {
			await executar('INSERT INTO itens_carac (CARAC, ITEM, VALOR, VALOR_REDUZIDO) VALUES (:carac, :item, :valor, :valor_reduzido)', { ...v, carac, item: i + 1 }, transaction);
		}
	}
}

const paraLog = (c) => (c ? { descricao: c.descricao, descricao_reduzida: c.descricao_reduzida, ordem: c.ordem, valores: (c.valores || []).map((v) => v.valor).join(', ') } : null);

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (057.02)');
	try {
		const { dados, valores, problemas } = await montar(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		const codigo = await publico.transaction(async (transaction) => {
			const [id] = await publico.query('INSERT INTO carac_grade (DESCRICAO, DESCRICAO_REDUZIDA, ORDEM) VALUES (:descricao, :descricao_reduzida, :ordem)', { replacements: dados, transaction, type: QueryTypes.INSERT });
			await gravarValores(id, valores, transaction);
			return id;
		});
		const carac = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(carac), descricao: carac.descricao });
		res.json(carac);
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar', 'Alterar (057.03)');
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	try {
		const antes = await ler(codigo);
		if (!antes) return res.status(404).json({ message: 'Característica não encontrada.' });
		const { dados, valores, problemas } = await montar(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		await publico.transaction(async (transaction) => {
			await executar('UPDATE carac_grade SET DESCRICAO = :descricao, DESCRICAO_REDUZIDA = :descricao_reduzida, ORDEM = :ordem WHERE CODIGO = :codigo', { ...dados, codigo }, transaction);
			await gravarValores(codigo, valores, transaction);
		});
		const depois = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir', 'Excluir (057.04)');
	const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean);
	try {
		const caracs = [];
		for (const codigo of codigos) {
			const c = await ler(codigo);
			if (c) caracs.push(c);
		}
		if (!caracs.length) return res.status(404).json({ message: 'Característica(s) não encontrada(s).' });
		const emUso = caracs.filter((c) => Number(c.qtd_grades) > 0);
		if (emUso.length) return res.status(409).json({ message: `Característica usada em grades não pode ser excluída. ${emUso.map((c) => `${c.descricao}: ${c.qtd_grades} grade(s)`).join('; ')}` });
		await publico.transaction(async (transaction) => {
			for (const c of caracs) {
				await executar('DELETE FROM itens_carac WHERE CARAC = :codigo', c, transaction);
				await executar('DELETE FROM carac_grade WHERE CODIGO = :codigo', c, transaction);
			}
		});
		for (const c of caracs) await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'E', antes: paraLog(c), descricao: c.descricao });
		res.json({ message: `${caracs.length} característica(s) removida(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A característica ainda é usada na tabela ${tabela} do SAX desktop.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
