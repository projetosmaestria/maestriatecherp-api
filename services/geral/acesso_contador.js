const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Acesso do contador (docs/contador/01_decisoes.md): colaborador com cad_vend.TIPO_ACESSO = 'CONTADOR'
 * (script_acesso_contador.sql), alguém de fora da empresa. Regras:
 *   - entra só pela conta Xkey (o login por usuário e senha é recusado) e nunca é supervisor;
 *   - ACESSO_VALIDO_ATE é o último dia de acesso (nulo = sem prazo): vencido, não entra e a sessão aberta acaba;
 *   - só chama as rotas de utils/contador_rotas.js (middlewares/verificarjwt.js).
 * Base sem as colunas: ninguém é contador. Outra falha de consulta é lançada (nunca libera o acesso por erro).
 */

const MSG_LOGIN = 'O acesso do contador é só pela conta MaestriaTech: volte e entre com o seu e-mail e senha da MaestriaTech.';
const MSG_VENCIDO = 'O seu acesso de contador venceu. Peça à empresa para renovar o prazo.';
const MSG_SEM_COLUNA = 'O acesso do contador ainda não está disponível nesta base (falta atualizar o banco de dados).';
const MSG_ROTA = 'Esta consulta ou ação não faz parte do acesso do contador.';
const DIAS_AVISO = 15;

const CACHE_MS = 30 * 1000;
const SEM_COLUNA_MS = 5 * 60 * 1000;
const estado = bancoEmpresa.porEmpresa(() => ({ usuarios: new Map(), semColunaAte: 0 }));

const INTERNO = Object.freeze({ contador: false, valido_ate: null });
const semColuna = (erro) => /Unknown column '[^']*(TIPO_ACESSO|ACESSO_VALIDO_ATE)'/i.test(String((erro && erro.original && erro.original.sqlMessage) || (erro && erro.message) || ''));

const hoje = (agora = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
const vencido = (a, agora) => !!(a && a.contador && a.valido_ate && a.valido_ate < hoje(agora));

/** Lê do banco, sem cache: { contador, valido_ate, disponivel }. */
async function lerAgora(codigo) {
	try {
		const [c] = await publico.query("SELECT TIPO_ACESSO tipo_acesso, IF(ACESSO_VALIDO_ATE > '1900-01-01', DATE_FORMAT(ACESSO_VALIDO_ATE, '%Y-%m-%d'), NULL) valido_ate FROM cad_vend WHERE CODIGO = :codigo",
			{ replacements: { codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
		const contador = !!c && c.tipo_acesso === 'CONTADOR';
		return { contador, valido_ate: contador ? c.valido_ate || null : null, disponivel: true };
	} catch (erro) {
		if (semColuna(erro)) return { ...INTERNO, disponivel: false };
		throw erro;
	}
}

/** Situação do colaborador, guardada por 30 segundos (chamada em toda requisição). */
async function ler(codigo) {
	const e = estado();
	const agora = Date.now();
	if (e.semColunaAte > agora) return INTERNO;
	const guardado = e.usuarios.get(Number(codigo));
	if (guardado && agora - guardado.em < CACHE_MS) return guardado.valor;
	const valor = await lerAgora(codigo);
	if (!valor.disponivel) {
		e.semColunaAte = agora + SEM_COLUNA_MS;
		return INTERNO;
	}
	e.usuarios.set(Number(codigo), { valor, em: agora });
	return valor;
}

/** Dos códigos informados, os que são contadores (selo da listagem). */
async function contadores(codigos) {
	if (!codigos.length || estado().semColunaAte > Date.now()) return new Set();
	try {
		const linhas = await publico.query("SELECT CODIGO codigo FROM cad_vend WHERE TIPO_ACESSO = 'CONTADOR' AND CODIGO IN (:codigos)", { replacements: { codigos }, type: QueryTypes.SELECT });
		return new Set(linhas.map((l) => Number(l.codigo)));
	} catch (erro) {
		if (semColuna(erro)) return new Set();
		throw erro;
	}
}

const esquecer = (codigo) => estado().usuarios.delete(Number(codigo));

/** Data informada pela tela: null sem prazo; undefined quando inválida. */
function dataInformada(v) {
	if (v === null || v === undefined || v === '') return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
	if (!m) return undefined;
	const d = new Date(`${v}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : undefined;
}

module.exports = { MSG_LOGIN, MSG_VENCIDO, MSG_SEM_COLUNA, MSG_ROTA, DIAS_AVISO, INTERNO, hoje, vencido, lerAgora, ler, contadores, esquecer, dataInformada };
