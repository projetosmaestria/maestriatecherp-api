const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/shp_ordem_fatur_filtros');
const regraCfop = require('../fiscal/tributacao/regras/cfop');
const { cabecalhoPreNota } = require('./ordem_repasse_prenota');
const { seriesDaTransacao } = require('./ordem_repasse_acoes');
const calc = require('./shp_ordem_calculo');

/*
 * Shopping > Ordens de faturamento (SAX desktop: SHOPPING/u_consultaOrdensFaturCondominio.pas,
 * u_cadastroOrdensFaturCondominio.pas e FuncoesShopping.pas): cadastro, prévia e relatório, sem HTTP. O definitivo e os
 * estornos ficam em shp_ordem_faturamento.js; as contas, em shp_ordem_calculo.js. Decisões em docs/shopping/README.md.
 *   - uma ordem por empresa, tipo (C condomínio, P publicidade) e vencimento; repetida, só com confirmação;
 *   - a prévia guarda uma linha por box e cobrado (shp_previa_fatur), os serviços de cada linha
 *     (shp_previa_mvto_servicos; o crédito com valor negativo) e prende os extras (shp_extras.ID_ORDEMFATUR);
 *   - alterar a ordem apaga a prévia e solta os extras. Mudança em locação, extra ou box deixa a prévia desatualizada: ao
 *     ler e ao faturar, tudo é calculado de novo e comparado com o que está gravado;
 *   - excluir só ordem não faturada, tudo ou nada.
 * `filtroFilial` é o trecho de filiais.condicao(req, 'O.FILIAL'): ordem de empresa não liberada "não existe".
 */

class ErroOrdem extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'confirmar' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const { SQL, TIPOS, SITUACOES, dataSql } = filtros;
const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;
const MAX_VALOR = 99999999.99;
const MAX_DESCRICAO = 100;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const int = (v) => parseInt(v, 10) || 0;
const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
async function executar(sql, replacements, transaction) {
	const [r] = await principal.query(sql, { replacements, transaction });
	return Number(r && r.affectedRows !== undefined ? r.affectedRows : 0);
}
async function inserir(sql, replacements, transaction) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
	return Number(id) || 0;
}
/** INSERT de várias linhas; `linhas`: uma lista de valores por registro, na ordem das colunas. */
async function inserirVarias(tabela, colunas, linhas, transaction) {
	for (let i = 0; i < linhas.length; i += 200) {
		await principal.query(`INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES ?`, { replacements: [linhas.slice(i, i + 200)], transaction });
	}
}
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => `\\${c}`);
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => calc.reais(calc.cent(v));
const invalido = (problemas) => new ErroOrdem('invalido', problemas.join(' '), { erros: problemas });
const descrever = (r) => `Ordem ${r.numero}${r.descricao ? ` - ${r.descricao}` : ''}`;

// ---------------------------------------------------------------- leitura e listagem

const CAMPOS_LEITURA = () => `O.CODIGO codigo, TRIM(O.DESCRICAO) descricao, ${dataSql('O.DATA_FATUR')} data_fatur, ${dataSql('O.VENCIMENTO')} vencimento, O.SERVICO servico,
	O.VALOR valor, O.TOTAL_CALCULADO total_calculado, O.TOTAL_EXTRAS total_extras, O.FILIAL filial, ${SQL.empresa()} empresa_nome, O.TRANSACAO transacao,
	TRIM(T.NOME) transacao_nome, O.SERIE serie, TRIM(S.NOME) serie_nome, O.CONTA plano_financeiro, TRIM(PF.NOME) plano_nome, O.DEFINITIVO definitivo,
	${SQL.situacao()} situacao`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo), numero: int(l.codigo), descricao: txt(l.descricao), filial: int(l.filial), empresa_nome: txt(l.empresa_nome),
		valor: Number(l.valor) || 0, total_calculado: Number(l.total_calculado) || 0, total_extras: Number(l.total_extras) || 0,
		total: centavos(Number(l.total_calculado) + Number(l.total_extras)),
		transacao: int(l.transacao), transacao_nome: txt(l.transacao_nome), serie: int(l.serie), serie_nome: txt(l.serie_nome),
		plano_financeiro: int(l.plano_financeiro), plano_nome: txt(l.plano_nome), definitivo: l.definitivo === 'S' ? 'S' : 'N',
	};
}

/** Ordem no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE O.CODIGO = :codigo ${filtroFilial}`, { codigo }, transaction);
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroOrdem('nao_encontrado', `Ordem de faturamento ${codigo} não encontrada.`);
	return r;
}

/** Trava a ordem até o fim da transação e devolve como está agora. */
async function travarOrdem(codigo, filtroFilial, transaction) {
	await consultar('SELECT CODIGO codigo FROM shp_ordens_fatur WHERE CODIGO = :codigo FOR UPDATE', { codigo }, transaction);
	return lerOuFalhar(codigo, filtroFilial, transaction);
}

const ORDENACOES = {
	codigo: 'O.CODIGO', descricao: 'O.DESCRICAO', servico: 'O.SERVICO', filial: 'O.FILIAL', data_fatur: 'O.DATA_FATUR', vencimento: 'O.VENCIMENTO', valor: 'O.VALOR',
	total_extras: 'O.TOTAL_EXTRAS', total_calculado: 'O.TOTAL_CALCULADO', total: SQL.total(), situacao: 'situacao',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, O.CODIGO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, O.CODIGO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'O.CODIGO DESC';
}

function montarWhere(q, { permitido, filtroFilial }) {
	const where = [`O.CODIGO <> 0 ${filtroFilial}`];
	const repl = {};
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `O.CODIGO IN (${ids.join(',')})` : '1 = 0');
	}
	if (SITUACOES[q.situacao]) { where.push(`${SQL.situacao()} = :situacao`); repl.situacao = q.situacao; }
	if (TIPOS[q.servico]) { where.push('O.SERVICO = :servico'); repl.servico = q.servico; }
	if (int(q.filial) > 0) { where.push('O.FILIAL = :filial'); repl.filial = int(q.filial); }
	if (dataIso(q.vencimento_inicio)) { where.push('O.VENCIMENTO >= :vencimentoInicio'); repl.vencimentoInicio = dataIso(q.vencimento_inicio); }
	if (dataIso(q.vencimento_fim)) { where.push('O.VENCIMENTO <= :vencimentoFim'); repl.vencimentoFim = dataIso(q.vencimento_fim); }
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const busca = ['O.DESCRICAO LIKE :texto', 'T.NOME LIKE :texto', 'PF.NOME LIKE :texto'];
		if (/^\d+$/.test(texto)) { busca.push('O.CODIGO = :numeroBusca'); repl.numeroBusca = Number(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroOrdem('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND '), repl };
}

/** Listagem, com os totais de todos os registros dos filtros. */
async function listar(q, { permitido, filtroFilial = '' }) {
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(O.VALOR) valor, SUM(O.TOTAL_EXTRAS) extras, SUM(${SQL.total()}) cobrado FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const total = int(t && t.total);
	const totais = { valor: centavos(t && t.valor), extras: centavos(t && t.extras), cobrado: centavos(t && t.cobrado) };
	if (q.somente_total === '1') return { total, totais };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(int(q.offset), 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total, totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- opções e validação

/** Transações de venda de serviço (saída) ativas da empresa, com as séries de numeração automática. */
async function transacoesDaEmpresa(filial, transaction) {
	const linhas = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, COALESCE(CENTRO_CUSTO, 0) CENTRO_CUSTO, GERA_FINANCEIRO, TRIBUT, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5 FROM transacoes
		WHERE ENT_SAI = 'S' AND FILIAL = :filial AND SERVICOS = 'S' AND TIPO = 'V' AND ATIVA <> 'N' ORDER BY NOME`, { filial }, transaction);
	const lista = [];
	for (const tr of linhas) {
		const series = (await seriesDaTransacao(transaction, filial, tr)).filter((s) => s.num_auto !== '3');
		lista.push({ codigo: int(tr.CODIGO), nome: txt(tr.NOME), plano_financeiro: int(tr.CENTRO_CUSTO), gera_financeiro: tr.GERA_FINANCEIRO === 'S' ? 'S' : 'N', series });
	}
	return lista;
}

async function nomesDosPlanos(codigos, transaction) {
	const lista = [...new Set(codigos.filter((c) => c > 0))];
	if (!lista.length) return {};
	const linhas = await consultar("SELECT CODIGO codigo, TRIM(NOME) nome FROM plano_financeiro WHERE CODIGO IN (:lista) AND TIPO = 'O'", { lista }, transaction);
	return Object.fromEntries(linhas.map((p) => [int(p.codigo), txt(p.nome)]));
}

/** Serviço do condomínio e da publicidade (Parâmetros do sistema > Shopping). */
async function servicosDaOrdem(transaction) {
	const [p] = await consultar('SELECT COALESCE(SERV_CONDOMINIO, 0) C, COALESCE(SERV_PUBLICIDADE, 0) P FROM parametros LIMIT 1', {}, transaction);
	const codigos = { C: int(p && p.C), P: int(p && p.P) };
	const lista = Object.values(codigos).filter((c) => c > 0);
	const nomes = lista.length ? await consultar(`SELECT CODIGO codigo, TRIM(APLICACAO) nome FROM ${PUB()}.cad_serv WHERE CODIGO IN (:lista)`, { lista }, transaction) : [];
	const de = (c) => { const s = nomes.find((x) => int(x.codigo) === c); return { codigo: s ? c : 0, nome: s ? txt(s.nome) : '' }; };
	return { C: de(codigos.C), P: de(codigos.P) };
}

/** Transações, séries, planos sugeridos e serviços para a empresa escolhida. */
async function opcoesDaEmpresa(filial, transaction) {
	const transacoes = await transacoesDaEmpresa(filial, transaction);
	const planos = await nomesDosPlanos(transacoes.map((t) => t.plano_financeiro), transaction);
	return { transacoes: transacoes.map((t) => ({ ...t, plano_nome: planos[t.plano_financeiro] || '', plano_financeiro: planos[t.plano_financeiro] ? t.plano_financeiro : 0 })), servicos: await servicosDaOrdem(transaction) };
}

/** Transação, série e plano da nota: devolve os problemas (vazio = pode faturar). */
async function problemasDaNota({ filial, transacao, serie, plano }, transaction) {
	const problemas = [];
	if (transacao <= 0) problemas.push('Informe a transação.');
	if (serie <= 0) problemas.push('Informe a série.');
	if (transacao > 0 && filial > 0) {
		const tr = (await transacoesDaEmpresa(filial, transaction)).find((t) => t.codigo === transacao);
		if (!tr) problemas.push(`A transação ${transacao} não é uma venda de serviço (saída) ativa da empresa ${filial}.`);
		else if (serie > 0 && !tr.series.some((s) => s.codigo === serie)) problemas.push(`A série ${serie} não é uma das séries de numeração automática da transação ${tr.nome || transacao}.`);
	}
	if (plano <= 0) problemas.push('Informe o plano financeiro.');
	else if (!(await nomesDosPlanos([plano], transaction))[plano]) problemas.push(`O plano financeiro ${plano} não existe ou não é uma conta que recebe lançamentos.`);
	return problemas;
}

async function validar(c, { antes = null, liberadas = null, transaction }) {
	const d = {
		descricao: txt(c.descricao), data_fatur: dataIso(c.data_fatur), vencimento: dataIso(c.vencimento), servico: txt(c.servico).toUpperCase(), valor: Number(c.valor),
		filial: int(c.filial), transacao: int(c.transacao), serie: int(c.serie), plano: codigoReal(c.plano_financeiro),
	};
	const problemas = [];
	if (d.filial <= 0) problemas.push('Informe a empresa.');
	else if (liberadas && !liberadas.map(Number).includes(d.filial)) problemas.push(`A empresa ${d.filial} não está liberada para você.`);
	else if (!antes || antes.filial !== d.filial) {
		const [e] = await consultar("SELECT COALESCE(ATIVO, 'S') ativo FROM empresas WHERE FILIAL = :f", { f: d.filial }, transaction);
		if (!e) problemas.push(`Empresa ${d.filial} não encontrada.`);
		else if (e.ativo === 'N') problemas.push(`A empresa ${d.filial} está inativa.`);
	}
	if (d.descricao.length > MAX_DESCRICAO) problemas.push(`A descrição tem no máximo ${MAX_DESCRICAO} caracteres.`);
	if (!TIPOS[d.servico]) problemas.push('Escolha o tipo: condomínio ou publicidade.');
	else if (!(await servicosDaOrdem(transaction))[d.servico].codigo) {
		problemas.push(`Falta o serviço ${d.servico === 'C' ? 'do condomínio' : 'da publicidade'} em Parâmetros > Parâmetros do sistema > Shopping.`);
	}
	if (!d.data_fatur) problemas.push('Informe a data do faturamento.');
	if (!d.vencimento) problemas.push('Informe o vencimento.');
	else if (d.data_fatur && d.vencimento < d.data_fatur) problemas.push('O vencimento não pode ser antes da data do faturamento.');
	if (!(Number.isFinite(d.valor) && centavos(d.valor) > 0 && d.valor <= MAX_VALOR)) problemas.push('Informe o valor da ordem (maior que zero).');
	problemas.push(...await problemasDaNota(d, transaction));
	if (problemas.length) throw invalido(problemas);
	d.valor = centavos(d.valor);
	return d;
}

/** Outra ordem da mesma empresa, tipo e vencimento: só grava com a confirmação. */
async function conferirRepetida(d, ignorar, transaction) {
	const repetidas = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM shp_ordens_fatur
		WHERE FILIAL = :filial AND SERVICO = :servico AND VENCIMENTO = :vencimento AND CODIGO <> :ignorar ORDER BY CODIGO LIMIT 5`, { filial: d.filial, servico: d.servico, vencimento: d.vencimento, ignorar }, transaction);
	if (!repetidas.length) return;
	throw new ErroOrdem('confirmar', `Já existe ordem de ${TIPOS[d.servico].toLowerCase()} desta empresa com vencimento em ${br(d.vencimento)}: ${repetidas.map((r) => descrever({ numero: r.codigo, descricao: txt(r.descricao) })).join('; ')}.`,
		{ confirmar: true });
}

// ---------------------------------------------------------------- gravação

const COLUNAS = { descricao: 'DESCRICAO', data_fatur: 'DATA_FATUR', vencimento: 'VENCIMENTO', servico: 'SERVICO', valor: 'VALOR', filial: 'FILIAL', transacao: 'TRANSACAO', serie: 'SERIE', plano: 'CONTA' };

async function incluir(corpo, { liberadas = null } = {}) {
	const c = corpo || {};
	const codigo = await principal.transaction(async (transaction) => {
		const d = await validar(c, { liberadas, transaction });
		if (c.confirmar !== 'S') await conferirRepetida(d, 0, transaction);
		return inserir(`INSERT INTO shp_ordens_fatur (${Object.values(COLUNAS).join(', ')}, TOTAL_CALCULADO, TOTAL_EXTRAS, DEFINITIVO)
			VALUES (${Object.keys(COLUNAS).map((k) => `:${k}`).join(', ')}, 0, 0, 'N')`, d, transaction);
	});
	return lerOuFalhar(codigo);
}

/** Notas da ordem que ainda existem no cadastro. */
const notasDaOrdem = (codigo, transaction) => consultar(`SELECT DISTINCT n.CODIGO codigo, n.NUMERO_NF numero FROM shp_fatur_ordem f JOIN cad_nf n ON n.CODIGO = f.ID_FATUR
	WHERE f.ID_ORDEM = :codigo ORDER BY n.NUMERO_NF`, { codigo }, transaction);

/** Apaga a prévia, solta os extras que ela prendia e zera os totais. */
async function apagarPrevia(codigo, transaction) {
	await executar('UPDATE shp_extras SET ID_ORDEMFATUR = 0 WHERE ID_ORDEMFATUR = :codigo AND ID_FATUR <= 0', { codigo }, transaction);
	const apagadas = await executar('DELETE FROM shp_previa_fatur WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('DELETE FROM shp_previa_mvto_servicos WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('DELETE FROM shp_previa_finalizado WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('UPDATE shp_ordens_fatur SET TOTAL_CALCULADO = 0, TOTAL_EXTRAS = 0 WHERE CODIGO = :codigo', { codigo }, transaction);
	return apagadas;
}

/** Altera a ordem ainda não faturada e apaga a prévia. Devolve { antes, depois, previa_apagada }. */
async function alterar(id, corpo, { filtroFilial = '', liberadas = null } = {}) {
	const c = corpo || {};
	const codigo = codigoReal(id);
	const { antes, apagada } = await principal.transaction(async (transaction) => {
		const atual = await travarOrdem(codigo, filtroFilial, transaction);
		if (atual.definitivo === 'S') throw new ErroOrdem('em_uso', `A ordem ${codigo} já foi faturada e não pode ser alterada. Para mudar, estorne a ordem.`);
		const d = await validar(c, { antes: atual, liberadas, transaction });
		if (c.confirmar !== 'S' && ['filial', 'servico', 'vencimento'].some((k) => d[k] !== atual[k])) await conferirRepetida(d, codigo, transaction);
		const mudou = Object.keys(COLUNAS).some((k) => d[k] !== (k === 'plano' ? atual.plano_financeiro : atual[k]));
		if (!mudou) return { antes: atual, apagada: false };
		const linhas = await apagarPrevia(codigo, transaction);
		await executar(`UPDATE shp_ordens_fatur SET ${Object.entries(COLUNAS).map(([k, col]) => `${col} = :${k}`).join(', ')} WHERE CODIGO = :codigo`, { ...d, codigo }, transaction);
		return { antes: atual, apagada: linhas > 0 };
	});
	return { antes, depois: await lerOuFalhar(codigo), previa_apagada: apagada };
}

/** Exclui as ordens informadas (números separados por vírgula), tudo ou nada; os extras voltam a ficar em aberto. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((x) => x > 0))].sort((a, b) => a - b);
	if (!codigos.length) throw new ErroOrdem('invalido', 'Informe as ordens a excluir.');
	return principal.transaction(async (transaction) => {
		const registros = [];
		const bloqueados = [];
		for (const codigo of codigos) {
			const r = await travarOrdem(codigo, filtroFilial, transaction);
			const notas = await notasDaOrdem(codigo, transaction);
			if (r.definitivo === 'S') bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos: ['já foi faturada; estorne antes de excluir'] });
			else if (notas.length) bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos: [`tem ${notas.length} nota(s) ligada(s); estorne antes de excluir`] });
			registros.push(r);
		}
		if (bloqueados.length) {
			throw new ErroOrdem('em_uso', `Nenhuma ordem foi excluída. Não podem ser excluídas: ${bloqueados.map((b) => `${b.nome}: ${b.usos[0]}`).join('; ')}.`, { bloqueados });
		}
		for (const codigo of codigos) {
			await apagarPrevia(codigo, transaction);
			await executar('DELETE FROM shp_fatur_ordem WHERE ID_ORDEM = :codigo', { codigo }, transaction);
			await executar('DELETE FROM shp_ordens_fatur WHERE CODIGO = :codigo', { codigo }, transaction);
		}
		return registros;
	});
}

// ---------------------------------------------------------------- cálculo

/** Boxes ativos com o coeficiente do tipo, a locação ativa na empresa e os proprietários com o cliente de cada um. */
async function boxesDaOrdem(ordem, transaction) {
	const coluna = ordem.servico === 'P' ? 'COEF_PUBLICIDADE' : 'COEF_CONDOMINIO';
	const [boxes, locacoes, socios] = [
		await consultar(`SELECT ID_BOX box, TRIM(NUMERO) nome, ${coluna} coeficiente FROM boxes WHERE ATIVO = 'True' ORDER BY ID_BOX`, {}, transaction),
		await consultar(`SELECT a.box, l.ID_LOCACAO codigo, l.ID_LOCATARIO locatario, l.AGRUPAR_BOLETO agrupar, c.CODIGO cliente
			FROM (SELECT sb.ID_BOX box, MAX(sl.ID_LOCACAO) locacao FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
				WHERE sl.ATIVO = 'S' AND sl.ID_FILIAL = :filial GROUP BY sb.ID_BOX) a
			JOIN shp_locacoes l ON l.ID_LOCACAO = a.locacao LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = l.ID_LOCATARIO AND l.ID_LOCATARIO > 0`, { filial: ordem.filial }, transaction),
		// Cliente do proprietário: o "Cliente cópia" do fornecedor; senão o cliente que aponta para ele
		await consultar(`SELECT s.LIG_ID_BOX box, s.LIG_CODIGO_SOCIO codigo, s.QUOTA_SOCIO quota, s.PRINCIPAL principal, TRIM(f.RAZAO_SOCIAL) nome,
				COALESCE(c.CODIGO, (SELECT MIN(k.CODIGO) FROM ${PUB()}.cad_clie k WHERE k.FORNECEDOR_COPIA_ID = s.LIG_CODIGO_SOCIO), 0) cliente
			FROM box_socios s JOIN boxes b ON b.ID_BOX = s.LIG_ID_BOX AND b.ATIVO = 'True' LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = f.CLIENTE_COPIA_ID AND f.CLIENTE_COPIA_ID > 0
			WHERE s.LIG_CODIGO_SOCIO > 0 ORDER BY s.LIG_ID_BOX, s.ID_CONTROLE`, {}, transaction),
	];
	const porBox = new Map(locacoes.map((l) => [int(l.box), { codigo: int(l.codigo), locatario: int(l.locatario), cliente: int(l.cliente), agrupar: l.agrupar === 'S' }]));
	return boxes.map((b) => ({
		box: int(b.box), nome: txt(b.nome) || `Box ${b.box}`, coeficiente: Number(b.coeficiente) || 0, locacao: porBox.get(int(b.box)) || null,
		socios: socios.filter((s) => int(s.box) === int(b.box)).map((s) => ({ codigo: int(s.codigo), nome: txt(s.nome), quota: Number(s.quota) || 0, principal: s.principal === 'True', cliente: int(s.cliente) })),
	}));
}

/** Extras que cabem na ordem: do tipo e da empresa dela, com vencimento até o da ordem, em aberto ou já presos por ela. */
const extrasDaOrdem = async (ordem, transaction, travar) => (await consultar(`SELECT X.ID id, X.LIG_ID_IMOVEL box, X.LIG_ID_SERVICO servico, X.VALOR valor, X.DEB_CRE deb_cre FROM shp_extras X
	WHERE X.TIPO_FATURAMENTO = :servico AND X.ID_FILIAL = :filial AND X.TIPO_IMOVEL = 'B' AND X.ID_FATUR <= 0 AND X.VALOR > 0
		AND (X.ID_ORDEMFATUR <= 0 OR X.ID_ORDEMFATUR = :ordem) AND X.VENCIMENTO > '1900-01-01' AND X.VENCIMENTO <= :vencimento
	ORDER BY X.VENCIMENTO, X.ID ${travar ? 'FOR UPDATE' : ''}`, { servico: ordem.servico, filial: ordem.filial, ordem: ordem.numero, vencimento: ordem.vencimento }, transaction))
	.map((x) => ({ id: int(x.id), box: int(x.box), servico: int(x.servico), valor: Number(x.valor) || 0, deb_cre: x.deb_cre }));

/** Calcula a prévia como está agora. `travar`: prende os extras até o fim da transação. */
async function calcular(ordem, { transaction, travar = false } = {}) {
	const servico = (await servicosDaOrdem(transaction))[ordem.servico].codigo;
	if (!servico) throw new ErroOrdem('invalido', `Falta o serviço ${ordem.servico === 'C' ? 'do condomínio' : 'da publicidade'} em Parâmetros > Parâmetros do sistema > Shopping.`);
	const extras = await extrasDaOrdem(ordem, transaction, travar);
	const boxes = await boxesDaOrdem(ordem, transaction);
	const r = calc.calcularPrevia({ valor: ordem.valor, servico, boxes, extras });
	const fora = extras.filter((x) => !boxes.some((b) => b.box === x.box));
	if (fora.length) r.avisos.push({ tipo: 'extra_sem_box', quantidade: fora.length, extras: fora.slice(0, 20).map((x) => x.id) });
	return r;
}

const CLIENTE_SQL = () => `SELECT CODIGO, TRIM(NOME) NOME, FIS_JUR, CONTRIB, CONSUMIDOR_FINAL, SUFRAMA, ATIV_EMPR, ESTADO, REGIME_TRIBUT, COBRAR_ACRESC, COD_CIDADE_IBGE FROM ${PUB()}.cad_clie WHERE CODIGO IN (:lista)`;

/** Clientes das linhas: Map código -> cadastro. */
async function clientes(codigos, transaction) {
	const lista = [...new Set(codigos.filter((c) => c > 0))];
	if (!lista.length) return new Map();
	return new Map((await consultar(CLIENTE_SQL(), { lista }, transaction)).map((c) => [int(c.CODIGO), c]));
}

const empresaDaNota = async (filial, transaction) => (await consultar(`SELECT FILIAL, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB, COD_CIDADE_IBGE, ISSQN, REC_PADRAO, FRETE, TIPO_EQUIFAX, SEPAR_AUTO_EXPED
	FROM empresas WHERE FILIAL = :filial`, { filial }, transaction))[0];

/** Devolve cfop(cliente, servico): o CFOP pelas regras da transação, consultado uma vez por perfil de cliente e serviço. */
function buscadorCfop({ empresa, transacao, transaction }) {
	const guardados = new Map();
	return async (cliente, servico) => {
		const chave = [cliente.ESTADO, cliente.CONTRIB, cliente.ATIV_EMPR, cliente.SUFRAMA, cliente.FIS_JUR, cliente.CONSUMIDOR_FINAL, servico].join('|');
		if (!guardados.has(chave)) {
			const ctx = cabecalhoPreNota({ empresa, cliente, tipoTransacao: 'V', transacao });
			guardados.set(chave, (await regraCfop.buscar(ctx, { servico }, { transaction })).cfopFormatado || '');
		}
		return guardados.get(chave);
	};
}

/** Põe o CFOP em cada item das linhas (a nota de cada cliente tem o seu). */
async function preencherCfop(linhas, ordem, transaction) {
	const cadastro = await clientes(linhas.map((l) => l.cliente), transaction);
	const cfop = buscadorCfop({ empresa: await empresaDaNota(ordem.filial, transaction), transacao: ordem.transacao, transaction });
	for (const l of linhas) {
		const cliente = cadastro.get(l.cliente);
		for (const i of l.itens) i.cfop = cliente ? await cfop(cliente, i.servico) : '';
		l.cfop = listaCfop(l.itens);
	}
	return cadastro;
}
const listaCfop = (itens) => [...new Set(itens.map((i) => i.cfop).filter(Boolean))].join('/').slice(0, 20);

/** O que está pendente ou merece aviso, em texto. */
function mensagens(r) {
	const pendencias = r.pendencias.map((p) => {
		if (p.tipo === 'sem_dono') return `${p.nome}: sem locação ativa nesta empresa e sem proprietário no cadastro do box.`;
		if (p.tipo === 'locatario') return `${p.nome}: o locatário da locação ${p.locacao} não existe mais no cadastro de clientes.`;
		return `${p.nome}: o proprietário ${p.socio}${p.socio_nome ? ` - ${p.socio_nome}` : ''} não tem cliente vinculado (Cadastros > Fornecedores).`;
	});
	if (r.diferenca) pendencias.push(`Sobraram R$ ${fmt(r.diferenca)} sem rateio: a soma dos boxes não fecha com o valor da ordem. Confira os coeficientes e a quota dos proprietários.`);
	const avisos = r.avisos.map((a) => {
		if (a.tipo === 'coeficiente') return `Os coeficientes dos boxes ativos somam ${(a.soma * 100).toLocaleString('pt-BR', { maximumFractionDigits: 5 })}%, e não 100%.`;
		if (a.tipo === 'credito') return `${a.nome}: o crédito (R$ ${fmt(a.creditos)}) cobre a cobrança inteira (R$ ${fmt(a.debitos)}). O box fica fora desta ordem e os extras dele continuam em aberto.`;
		if (a.tipo === 'quota') return `${a.nome}: as quotas dos proprietários somam ${a.soma.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%, e não 100%.`;
		return `${a.quantidade} extra(s) de box inativo ou excluído ficam fora da ordem: ${a.extras.join(', ')}${a.quantidade > a.extras.length ? '...' : ''}.`;
	});
	return { pendencias, avisos };
}

// ---------------------------------------------------------------- prévia

/** Gera (ou refaz) a prévia da ordem. Devolve { antes, depois, linhas }. */
async function gerarPrevia(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const { antes, linhas } = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		if (ordem.definitivo === 'S') throw new ErroOrdem('em_uso', `A ordem ${codigo} já foi faturada. Para refazer a prévia, estorne a ordem.`);
		if ((await notasDaOrdem(codigo, transaction)).length) throw new ErroOrdem('em_uso', `A ordem ${codigo} tem notas ligadas a ela. Estorne a ordem antes de refazer a prévia.`);
		await apagarPrevia(codigo, transaction);
		const r = await calcular(ordem, { transaction, travar: true });
		if (!r.linhas.length) throw new ErroOrdem('invalido', 'Nenhum box tem o que cobrar nesta ordem. Confira os coeficientes, as locações e os proprietários dos boxes.', { erros: mensagens(r).pendencias });
		await preencherCfop(r.linhas, ordem, transaction);
		const dia = hoje();
		await inserirVarias('shp_previa_fatur', ['ID_ORDEM', 'ID_LOCACAO', 'ID_LOCATARIO', 'ID_SOCIO_PRINC', 'QUOTA_SOCIO', 'VALOR_CALCULADO', 'ID_CODIGO_IMOVEL', 'TIPO_IMOVEL', 'VALOR_EXTRA', 'CFOP', 'DATA_CADASTRO', 'ID_CLIENTE'],
			r.linhas.map((l) => [codigo, l.locacao, l.locatario, l.socio, l.quota, l.calculado, l.box, 'B', l.extra, l.cfop, dia, l.cliente]), transaction);
		await inserirVarias('shp_previa_mvto_servicos', ['ID_ORDEM', 'ID_CLIENTE', 'ID_SERVICO', 'CFOP', 'VALOR', 'ID_CODIGO_IMOVEL', 'TIPO_IMOVEL', 'ID_FATUR', 'TIPO_CLIENTE', 'TIPO_FATUR'],
			r.linhas.flatMap((l) => l.itens.map((i) => [codigo, l.cliente, i.servico, i.cfop, i.valor, l.box, 'B', 0, l.locacao ? 'L' : 'P', ordem.servico])), transaction);
		if (r.extras.length) await executar('UPDATE shp_extras SET ID_ORDEMFATUR = :codigo WHERE ID IN (:extras)', { codigo, extras: r.extras }, transaction);
		await executar('UPDATE shp_ordens_fatur SET TOTAL_CALCULADO = :calculado, TOTAL_EXTRAS = :extras WHERE CODIGO = :codigo', { calculado: r.total_calculado, extras: r.total_extras, codigo }, transaction);
		return { antes: ordem, linhas: r.linhas.length };
	});
	return { antes, depois: await lerOuFalhar(codigo), linhas };
}

/** Linhas gravadas da prévia, com os nomes, os serviços e, na ordem faturada, a nota e o título. */
async function linhasGravadas(ordem, transaction) {
	const codigo = ordem.numero;
	const linhas = await consultar(`SELECT P.ID_PREVIA id, P.ID_CODIGO_IMOVEL box, TRIM(B.NUMERO) box_nome, P.ID_LOCACAO locacao, P.ID_LOCATARIO locatario, P.ID_SOCIO_PRINC socio, P.ID_CLIENTE cliente,
			P.QUOTA_SOCIO quota, P.VALOR_CALCULADO calculado, P.VALOR_EXTRA extra, P.CFOP cfop, COALESCE(FI.AGRUPADO, L.AGRUPAR_BOLETO, 'N') agrupar,
			TRIM(C.NOME) cliente_nome, TRIM(C.APELIDO) cliente_fantasia, TRIM(F.RAZAO_SOCIAL) socio_nome
		FROM shp_previa_fatur P LEFT JOIN boxes B ON B.ID_BOX = P.ID_CODIGO_IMOVEL LEFT JOIN shp_locacoes L ON L.ID_LOCACAO = P.ID_LOCACAO AND P.ID_LOCACAO > 0
		LEFT JOIN shp_previa_finalizado FI ON FI.ID_PREVIA_FINAL = P.LIG_ID_FINALIZADO AND FI.ID_ORDEM = P.ID_ORDEM
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = P.ID_CLIENTE LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = P.ID_SOCIO_PRINC AND P.ID_SOCIO_PRINC > 0
		WHERE P.ID_ORDEM = :codigo ORDER BY P.ID_PREVIA`, { codigo }, transaction);
	const itens = await consultar(`SELECT M.ID_CODIGO_IMOVEL box, M.ID_CLIENTE cliente, M.ID_SERVICO servico, TRIM(S.APLICACAO) servico_nome, M.VALOR valor, M.CFOP cfop
		FROM shp_previa_mvto_servicos M LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = M.ID_SERVICO WHERE M.ID_ORDEM = :codigo ORDER BY M.ID`, { codigo }, transaction);
	const filas = new Map();
	for (const i of itens) {
		const chave = `${int(i.box)}|${int(i.cliente)}`;
		if (!filas.has(chave)) filas.set(chave, []);
		filas.get(chave).push({ servico: int(i.servico), servico_nome: txt(i.servico_nome) || `Serviço ${i.servico}`, valor: Number(i.valor) || 0, cfop: txt(i.cfop) });
	}
	const chaveDe = (l) => `${int(l.box)}|${int(l.cliente)}`;
	const restantes = new Map();
	linhas.forEach((l) => restantes.set(chaveDe(l), (restantes.get(chaveDe(l)) || 0) + 1));
	return linhas.map((l) => {
		const chave = chaveDe(l);
		const fila = filas.get(chave) || [];
		const total = calc.cent(Number(l.calculado) + Number(l.extra));
		// Dois proprietários com o mesmo cliente no mesmo box: cada linha fica com os serviços que somam o total dela
		const meus = [];
		if (restantes.get(chave) === 1) meus.push(...fila.splice(0));
		else { let soma = 0; while (fila.length && soma !== total) { const i = fila.shift(); meus.push(i); soma += calc.cent(i.valor); } }
		restantes.set(chave, restantes.get(chave) - 1);
		return {
			box: int(l.box), box_nome: txt(l.box_nome) || `box excluído (${l.box})`, locacao: int(l.locacao), locatario: int(l.locatario), socio: int(l.socio), socio_nome: txt(l.socio_nome), cliente: int(l.cliente),
			cliente_nome: txt(l.cliente_nome), cliente_fantasia: txt(l.cliente_fantasia), quota: Number(l.quota) || 0, calculado: Number(l.calculado) || 0, extra: Number(l.extra) || 0,
			total: calc.reais(total), agrupar: l.agrupar === 'S', cfop: txt(l.cfop), itens: meus,
		};
	});
}

/** Nota e título de cada box da ordem faturada: Map "box|cliente" -> { nota, serie, titulo... }. */
async function notasPorBox(codigo, transaction) {
	const linhas = await consultar(`SELECT DISTINCT b.ID_CODIGO_IMOVEL box, n.CODIGO_CLI_FOR cliente, n.CODIGO nota_codigo, n.NUMERO_NF nota, n.TOTAL_NF nota_total, r.CODIGO titulo_codigo, TRIM(r.DOCUMENTO) titulo
		FROM shp_fatur_ordem f JOIN cad_nf n ON n.CODIGO = f.ID_FATUR JOIN shp_fatur_box b ON b.ID_FATUR = n.CODIGO
		LEFT JOIN ${FIN()}.ct_receb r ON r.CODIGO = b.ID_CT_RECEB AND b.ID_CT_RECEB > 0 WHERE f.ID_ORDEM = :codigo ORDER BY n.NUMERO_NF`, { codigo }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = `${int(l.box)}|${int(l.cliente)}`;
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ nota_codigo: int(l.nota_codigo), nota: int(l.nota), nota_total: Number(l.nota_total) || 0, titulo_codigo: int(l.titulo_codigo), titulo: txt(l.titulo) });
	}
	return mapa;
}

/** Escolhe a nota da linha: no desktop, a locação sem agrupamento tem as notas de todos os boxes ligadas a cada um. */
function notaDaLinha(candidatas = [], total) {
	return candidatas.find((n) => calc.cent(n.nota_total) === calc.cent(total)) || candidatas[0] || null;
}

const somaDe = (lista, k) => calc.reais(lista.reduce((t, l) => t + calc.cent(l[k]), 0));

/** Situação da prévia gravada diante do cálculo de agora. */
async function conferirPrevia(ordem, linhas, transaction, travar = false) {
	const r = await calcular(ordem, { transaction, travar });
	const presos = (await consultar('SELECT ID id FROM shp_extras WHERE ID_ORDEMFATUR = :codigo AND ID_FATUR <= 0 ORDER BY ID', { codigo: ordem.numero }, transaction)).map((x) => int(x.id));
	const extras = [...r.extras].sort((a, b) => a - b);
	const igual = calc.assinatura(r.linhas) === calc.assinatura(linhas) && presos.join() === extras.join();
	return { calculo: r, desatualizada: !igual, ...mensagens(r) };
}

/**
 * Prévia da ordem para a tela e para o relatório: blocos de locatários (L) e de proprietários (P), uma linha por box, com o
 * total da nota quando agrupa. `desatualizada`, `pendencias` e `avisos` vêm do cálculo refeito na hora (só na não faturada).
 */
async function lerPrevia(id, { filtroFilial = '' } = {}) {
	const ordem = await lerOuFalhar(codigoReal(id), filtroFilial);
	const linhas = await linhasGravadas(ordem);
	const faturada = ordem.definitivo === 'S';
	const notas = calc.montarNotas(linhas);
	const daNota = faturada ? await notasPorBox(ordem.numero) : new Map();
	const conferencia = faturada || !linhas.length ? { desatualizada: false, pendencias: [], avisos: [] } : await conferirPrevia(ordem, linhas).catch((e) => {
		if (e instanceof ErroOrdem) return { desatualizada: true, pendencias: [e.message], avisos: [] };
		throw e;
	});
	const saida = [];
	notas.forEach((n, i) => {
		n.linhas.forEach((l, k) => {
			const nota = notaDaLinha(daNota.get(`${l.box}|${l.cliente}`), n.total);
			saida.push({ ...l, bloco: l.locacao ? 'L' : 'P', grupo: i + 1, agrupada: n.agrupada && n.linhas.length > 1 ? 'S' : 'N', nota_total: k === 0 ? n.total : null, nota: nota ? nota.nota : 0, nota_codigo: nota ? nota.nota_codigo : 0, titulo: nota ? nota.titulo : '', titulo_codigo: nota ? nota.titulo_codigo : 0 });
		});
	});
	const bloco = (tipo) => {
		const dele = saida.filter((l) => l.bloco === tipo);
		return { linhas: dele, calculado: somaDe(dele, 'calculado'), extra: somaDe(dele, 'extra'), total: somaDe(dele, 'total'), notas: notas.filter((n) => (n.locacao ? 'L' : 'P') === tipo).length };
	};
	return {
		ordem, gerada: linhas.length ? 'S' : 'N', locatarios: bloco('L'), proprietarios: bloco('P'),
		totais: { calculado: somaDe(saida, 'calculado'), extra: somaDe(saida, 'extra'), total: somaDe(saida, 'total'), notas: notas.length, boxes: new Set(saida.map((l) => l.box)).size },
		desatualizada: conferencia.desatualizada ? 'S' : 'N', pendencias: conferencia.pendencias, avisos: conferencia.avisos,
	};
}

/** Resumo para a prévia lateral da listagem: a ordem, os números da prévia e, com a permissão, notas e títulos. */
async function resumo(id, { filtroFilial = '', verNotas = false, verTitulos = false } = {}) {
	const p = await lerPrevia(id, { filtroFilial });
	const codigo = p.ordem.numero;
	const [extras] = await consultar("SELECT COUNT(*) quantidade, SUM(IF(DEB_CRE = 'C', 0, VALOR)) debitos, SUM(IF(DEB_CRE = 'C', VALOR, 0)) creditos FROM shp_extras WHERE ID_ORDEMFATUR = :codigo", { codigo });
	const notas = verNotas ? (await consultar(`SELECT COUNT(*) quantidade, SUM(n.TOTAL_NF) valor, MIN(n.NUMERO_NF) primeira, MAX(n.NUMERO_NF) ultima FROM cad_nf n
		WHERE n.CODIGO IN (SELECT f.ID_FATUR FROM shp_fatur_ordem f WHERE f.ID_ORDEM = :codigo)`, { codigo }))[0] : null;
	const titulos = verTitulos ? (await consultar(`SELECT COUNT(*) quantidade, SUM(r.VALOR) valor, SUM(r.VALOR_PAGO) recebido, SUM(IF(r.DATA_PGTO > '1900-01-01', 0, 1)) em_aberto
		FROM ${FIN()}.ct_receb r WHERE r.CHAVE_MVTO IN (SELECT f.ID_FATUR FROM shp_fatur_ordem f WHERE f.ID_ORDEM = :codigo AND f.ID_FATUR > 0)`, { codigo }))[0] : null;
	const enumerar = (o) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v) || 0]));
	const enxuto = ({ notas: n, calculado, extra, total, linhas }) => ({ notas: n, boxes: linhas.length, calculado, extra, total });
	return {
		...p.ordem, gerada: p.gerada, desatualizada: p.desatualizada, pendencias: p.pendencias, avisos: p.avisos, totais: p.totais,
		locatarios: enxuto(p.locatarios), proprietarios: enxuto(p.proprietarios), extras: enumerar(extras), notas: enumerar(notas), titulos: enumerar(titulos),
	};
}

module.exports = {
	ErroOrdem, TIPOS, SITUACOES, codigoReal, listar, ler: lerOuFalhar, opcoesDaEmpresa, incluir, alterar, excluir, gerarPrevia, lerPrevia, resumo, descrever, br, fmt,
	// usados pelo definitivo (shp_ordem_faturamento.js) e pela chamada de capital (shp_chamada_capital.js)
	base: { codificar, escaparLike, centavos, nomesDosPlanos, consultar, executar, inserir, inserirVarias, PUB, FIN, int, txt, hoje, dataIso, invalido, travarOrdem, notasDaOrdem, apagarPrevia, linhasGravadas, conferirPrevia, preencherCfop, listaCfop, clientes, empresaDaNota, buscadorCfop, problemasDaNota, boxesDaOrdem },
};
