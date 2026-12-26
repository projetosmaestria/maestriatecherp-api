const fetch = require('node-fetch');
const contexto = require('../../../utils/contexto_requisicao');
const helper = require('../../../utils/helper.util');
const loginXkey = require('../../geral/login_xkey');
const acessoContador = require('../../geral/acesso_contador');
const area = require('../area_contador');
const regras = require('./regras');

/*
 * Leitura de um cliente para o painel do escritório. Só lê. No banco do cliente vale o colaborador vinculado à conta Xkey, desde
 * que seja contador: as permissões e as empresas (filiais) liberadas dele, como se tivesse entrado lá.
 */

const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/** Colaborador contador do usuário no banco atual: null (sem vínculo ou não é contador) ou { codigo, valido_ate, bloqueado }. */
async function conferirAcesso(usuarioId) {
	const c = await loginXkey.colaboradorDoUsuario(usuarioId);
	if (!c) return null;
	const a = await acessoContador.lerAgora(c.codigo);
	return a.contador ? { codigo: Number(c.codigo), valido_ate: a.valido_ate, bloqueado: c.bloqueado } : null;
}

/** Totais de pendências ou documentos da empresa. Banco sem a tabela: null. */
async function totais(consulta, req, filial, campos) {
	try {
		const { totais: t } = await consulta.listar(req, { filial, limit: 1 });
		return Object.fromEntries(Object.entries(campos).map(([nome, campo]) => [nome, t[campo]]));
	} catch (e) {
		if (consulta.semTabela(e)) return null;
		throw e;
	}
}

/** Linhas do cliente no banco atual, uma por empresa (filial) liberada. */
async function lerCliente(item, acesso, mes) {
	const base = { cnpj: item.cnpj, cliente: item.nome };
	if (acesso.bloqueado) return [regras.linha({ ...base, leitura: 'SEM_ACESSO' })];
	const req = { userId: acesso.codigo, supervisor: 'N', restrito: false, contador: true };
	return new Promise((ok, falha) => {
		contexto.executar({ userId: acesso.codigo, supervisor: 'N', restrito: false, acessadoPor: null }, async () => {
			const conferidas = new Map(); // a permissão é do usuário: uma consulta serve a todas as empresas
			const pode = (codigo) => {
				if (!conferidas.has(codigo)) conferidas.set(codigo, helper.verificarPermissao(codigo, acesso.codigo).then((v) => !!v));
				return conferidas.get(codigo);
			};
			const empresas = await require('../../../controllers/contabil/competencia_filtros').empresas(req);
			const verGuias = await pode('1076.01');
			const verPendencias = await pode('1077.01'); // a mesma permissão consulta pendências e documentos
			const bloqueado = { bloqueado: true, codigo: '1077.01' };
			const linhas = [];
			for (const { valor: filial } of empresas) {
				const [m, pendencias, validades] = await Promise.all([
					area.montar(req, { filial, mes }, pode),
					verPendencias ? totais(require('../contador_pendencia/consulta'), req, filial, { esperando: 'minha_vez' }) : bloqueado,
					verPendencias ? totais(require('../contador_documento/consulta'), req, filial, { a_vencer: 'a_vencer', vencidos: 'vencidos' }) : bloqueado,
				]);
				const { proximo, guias } = regras.resumoPrazos(m.prazos, verGuias);
				linhas.push(regras.linha({
					...base, leitura: 'OK', acesso_ate: acesso.valido_ate,
					empresa: { filial, nome: m.empresa.nome, cnpj_empresa: m.empresa.cnpj, uf: m.empresa.uf, simples: m.empresa.simples },
					blocos: m.blocos, proximo_prazo: proximo, guias, pendencias, validades,
				}));
			}
			return linhas;
		}).then(ok, falha);
	});
}

/** Clientes de um servidor próprio, pela API dele. Devolve { linhas, refazer }: refazer = a chave não vale mais lá. */
async function lerServidor(grupo, mes, { atualizar = false, limiteMs = 10000 } = {}) {
	const sem = (motivo, refazer) => ({
		linhas: grupo.empresas.map((e) => regras.linha({ cnpj: e.cnpj, cliente: e.nome, servidor_proprio: true, leitura: motivo === 'ENTRAR' ? 'ENTRAR' : 'ERRO', mensagem: regras.MENSAGENS[motivo] })), refazer,
	});
	if (!grupo.chave) return sem(grupo.motivo || 'FORA', grupo.motivo !== 'ENTRAR');
	const nomes = new Map(grupo.empresas.map((e) => [e.cnpj, e.nome]));
	const fim = Date.now() + limiteMs;
	let r = null;
	for (let primeira = true; Date.now() < fim; primeira = false) {
		const resta = Math.max(1000, fim - Date.now());
		try {
			const resposta = await fetch(`${grupo.api}contador_painel?mes=${mes}&esperar=${Math.max(1, Math.floor(resta / 1000) - 2)}${primeira && atualizar ? '&atualizar=1' : ''}`,
				{ headers: { Accept: 'application/json', 'x-chave-painel': grupo.chave }, timeout: resta });
			if (resposta.status === 401) return sem('FORA', true);
			const j = resposta.ok ? await resposta.json() : null;
			if (!j || !Array.isArray(j.empresas)) return sem('FORA', false);
			r = j;
		} catch (e) {
			console.error(`[Painel do escritório] API do cliente ${grupo.api}:`, e.message);
			break;
		}
		if (!r.em_andamento) break;
		await esperar(500);
	}
	if (!r) return sem('FORA', false);
	// O CNPJ e o nome são os da lista da Xkey: a API do cliente não acrescenta empresa de outro
	const linhas = r.empresas.filter((l) => l && nomes.has(l.cnpj)).map((l) => regras.linha({ ...l, cliente: nomes.get(l.cnpj), servidor_proprio: true }));
	const lidos = new Set(linhas.map((l) => l.cnpj));
	if (r.em_andamento) linhas.push(...sem('FORA').linhas.filter((l) => !lidos.has(l.cnpj)));
	return { linhas, refazer: false };
}

module.exports = { conferirAcesso, lerCliente, lerServidor };
