// Credenciais (senhas, tokens, chaves e segredos de integrações, bancos e certificados) só são lidas pela própria API
// para falar com as integrações: nunca saem nas respostas. Vale para qualquer rota, inclusive consultas SQL diretas,
// porque o filtro é aplicado na serialização do JSON (app.set('json replacer') em endpoints.js).
// Gravar continua permitido: o campo que não vem no corpo da requisição mantém o valor atual.

// Nomes que parecem credencial, mas são configuração (validade, formato, caminho, regras de senha do desktop...)
const NAO_SECRETO = /^(validade|formato|data|dias|avisa|caminho|expira|ativar|exigir|bloquear|tentativas|url|qtd|usa|usar|possui|tipo)_|^idtoken$/;
const SECRETO = /(^|_)(senha|password|passwd|secret|clientsecret|apikey|api_key|chave_api|frase_secreta|private_key)(_|$)|token|^certificado(_digital|_crt.*|_key.*)?$/;

/** true quando o nome do campo (atributo do model ou coluna do banco) guarda uma credencial. */
function ehCredencial(campo) {
	const nome = String(campo || '').toLowerCase();
	return SECRETO.test(nome) && !NAO_SECRETO.test(nome);
}

/**
 * Replacer do JSON das respostas: remove os valores de credenciais (texto, número ou Buffer).
 * Objetos com nome parecido continuam (ex.: pedido.token = { hash } do link público da OS).
 * Exceção: o token de sessão devolvido pelo login ({ auth: true, token }).
 */
function replacer(chave, valor) {
	if (!chave || !ehCredencial(chave)) return valor;
	if (chave === 'token' && this && this.auth === true) return valor;
	if (valor === null || valor === undefined) return valor;
	const buffer = typeof valor === 'object' && valor.type === 'Buffer' && Array.isArray(valor.data);
	if (typeof valor === 'object' && !buffer) return valor;
	return undefined;
}

/** Cópia do registro sem as credenciais (para montar o JWT ou respostas fora do res.json). */
function semCredenciais(registro) {
	if (!registro || typeof registro !== 'object') return registro;
	const dados = typeof registro.get === 'function' ? { ...registro.get({ plain: true }) } : { ...registro };
	Object.keys(dados).forEach((campo) => {
		if (ehCredencial(campo) && (dados[campo] === null || typeof dados[campo] !== 'object')) delete dados[campo];
	});
	return dados;
}

module.exports = { ehCredencial, replacer, semCredenciais };
