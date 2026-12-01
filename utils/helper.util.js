const Hashids = require("hashids/cjs");
const Op = require('sequelize').Op;
const bancoEmpresa = require('./banco_empresa');

function verificarCodificarPk(codigo) {
    if (codigo == null || codigo === '') {
        return codigo;
    }
    if (bancoEmpresa.config('COD_HASHED') == 1) {
        var hashids = new Hashids(process.env.SECRET, 30);
        var codigo_encoded = hashids.encode(codigo);

        if (codigo_encoded == "") {
            return codigo;
        } else {
            return codigo_encoded;
        }
    }
    return codigo;
}

function verificarDecodificarPk(codigo) {
    if (codigo == null || codigo === '') {
        return codigo;
    }
    if (bancoEmpresa.config('COD_HASHED') == 1) {
        var hashids = new Hashids(process.env.SECRET, 30);
		
		var strCodigo = String(codigo).replace(' ','');
		var codigo_decoded;
		try {
			codigo_decoded = hashids.decode(strCodigo)[0];
		} catch (e) {
			// Chave que não é hash (ex.: código de banco "001-9"): usa o valor como veio
			return codigo;
		}

		if (codigo_decoded === undefined || codigo_decoded == "") {
			return codigo;
		} else {
			return codigo_decoded;
		}
    }
    return codigo;
}

/**
 * Incrementa condições a partir do texto de busca
 * 
 * @param {string} txt // texto de busca
 * @param {array} campos // campos para a busca 
 * @param {array} where // condições pré definidas
 * @returns @array
 */
function buscaTexto(txt, campos, where = []){
	if (!Array.isArray(where)) {
		where = where ? [where] : [];
	}

	let start = txt.indexOf('"')
	let end = start+1 + txt.substring(start+1,txt.length).indexOf('"')
	
	if(start >= 0 && end > start){
		let subtxt = txt.substring(start+1,end)
		txt = txt.replace(subtxt, '')
		
		let cmp = {}
		for(let i = 0; i < campos.length; i++){ cmp[campos[i]] = { [Op.like]: `%${subtxt}%` }}

		where.push({ [Op.or]: cmp });
	}

	const termos = txt.replaceAll('"', '').split(' ').map(t => t.trim()).filter(t => t.length > 0);
	termos.forEach(t => {
		let cmp = {}
		for(let i = 0; i < campos.length; i++){ cmp[campos[i]] = { [Op.like]: `%${t}%` }}
		
		where.push({ [Op.or]: cmp });
	});

	return where
}

// campoCodigo: nome da COLUNA do código no banco (ex.: 'filial' em empresas), pois condições dentro de listas não são mapeadas pelo Sequelize
function tratarBuscaTextoOuCodigo(txt, camposTexto, where = [], campoCodigo = 'codigo') {
	if (!Array.isArray(where)) {
		where = where ? [where] : [];
	}

	if (typeof txt === 'undefined' || txt === null || String(txt).trim() === '') {
		return where;
	}

	let str = String(txt).trim();
	const lastChar = str.slice(-1);
	const codePart = str.slice(0, -1).trim();

	// Se termina com pontuação/caractere especial e tem código antes (ex: "10.", "10#", "10*")
	// Letra acentuada não é pontuação: "Norte do Paraná" é texto, não o código "Norte do Paran"
	if (codePart.length > 0 && /[^\p{L}\p{N}\s]/u.test(lastChar)) {
		where.push({ [Op.and]: { [campoCodigo]: verificarDecodificarPk(codePart) } });
		return where;
	}

	// Garante que o campo 'codigo' esteja presente na busca se não estiver na lista de campos
	const campos = [...camposTexto];
	if (!campos.includes(campoCodigo)) {
		campos.unshift(campoCodigo);
	}

	return buscaTexto(str, campos, where);
}

function criaCondicaoLista(params, where = [], defaultOrderField = "codigo"){
	if (!Array.isArray(where)) {
		where = where ? [where] : [];
	}

    if ((typeof params.data_inicial !== 'undefined' && params.data_inicial != '') || (typeof params.data_final !== 'undefined' && params.data_final != '')) {
		if (typeof params.data_inicial !== 'undefined' && params.data_inicial != '') {
			let data = new Date(params.data_inicial)
			data.setDate(data.getDate()-1)
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: data.toISOString().split('T')[0] }}});
		}
		if (typeof params.data_final !== 'undefined' && params.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: params.data_final }}});
		}
	}
	if (typeof params.ativo !== 'undefined' && params.ativo != '') {
		where.push({ ativo: `${params.ativo}` });
	}

	if (typeof params.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(params.offset);
	}
	if (typeof params.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(params.limit);
	}

	var campo = defaultOrderField || "codigo";
	var ordem = "desc";

	try {
		if(params.ordem){
			if (typeof params.ordem == 'string') {
				params.ordem = JSON.parse(params.ordem)
			}
			else if (typeof params.ordem == 'object') {
				params.ordem = [params.ordem]
			}
			
			if(params.ordem[0].campo){
				campo = params.ordem[0].campo
			}
			if(params.ordem[0].ordem){
				ordem = params.ordem[0].ordem
			}
		}
	}catch(err){
		throw err
	}

	if (limit == -1) {
        return { where: where, order: [[campo, ordem]] }
	} else {
		return { where: where, offset: offset, limit: limit, order: [[campo, ordem]] }
	}
}

function dateBRToUS(date) {
	let aux = date.split('/');
	aux = aux[2] + '-' + aux[1] + '-' + aux[0];
	return aux;
}

// Supervisor no cadastro do SAX: 'S' (aceita espaço e minúscula gravados pelo desktop)
function ehSupervisor(valor) {
	return String(valor ?? '').trim().toUpperCase() === 'S';
}

// Supervisor e usuário de acesso restrito (login "Acesso restrito") têm acesso total, mesmo sem as permissões vinculadas
async function verificarPermissao(permissao, userId) {
	try {
		// Usuário da requisição atual: o middleware verificarjwt já resolveu supervisor/restrito
		const contexto = require('./contexto_requisicao').atual();
		if (contexto && (contexto.restrito || (contexto.supervisor === 'S' && String(contexto.userId) === String(userId)))) {
			return true;
		}

		if (userId) {
			const Colaborador = require('../models/vendas/colaborador');
			const user = await Colaborador.findOne({
				where: { codigo: userId },
				attributes: ['supervisor']
			});
			if (user && ehSupervisor(user.supervisor)) {
				return true;
			}
		}

		const Permissoes = require('../models/vendas/permissoes');
		let perm = await Permissoes.findOne({
			where: {
				operacoes: permissao,
				colaborador: userId,
			}
		});

		if (perm != null) {
			return true;
		}
		return false;
	} catch (e) {
		console.error("Erro em verificarPermissao:", e);
		return false;
	}
}

module.exports = {
    verificarCodificarPk,
    verificarDecodificarPk,
    criaCondicaoLista,
	buscaTexto,
	tratarBuscaTextoOuCodigo,
	dateBRToUS,
	ehSupervisor,
	verificarPermissao
}