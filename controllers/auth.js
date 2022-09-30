var jwt = require('jsonwebtoken');

module.exports.auth = function(req, res) {
    if (req.body.usuario === 'test' && req.body.senha === '123') {
        const id = 1; //esse id viria do banco de dados
        const token = jwt.sign({ id }, process.env.SECRET, {
            //expiresIn: 300 // expires in 5min
        });
        return res.json({ auth: true, token: token });
    }

    res.status(500).json({ message: 'Login inválido!' });
}

module.exports.validaSenha = senha => {
    if(senha.length >= 8){
        let cha = 0;
        let min = 0;
        let mai = 0;
        let num = 0;
        let caracteres = ['!','@','#','$','%','¨','&','*','(',')','_','-','+','='];
        for(let i = 0; i < senha.length; i++){
            let ch = senha.charCodeAt(i);

            if(ch >= 48 && ch < 58){ // números
                num++;
            }else if(ch >= 65 && ch < 91){ // letras maiúsculas
                mai++;
            }else if(ch >= 97 && ch < 123){ // letras minúsculas
                min++;
            }else if(caracteres.includes(senha.charAt(i))){ // caracteres especiais
                cha++;
            }
        }

        if(cha > 0 && min > 0 && mai > 0 && num > 0){
            return true;
        }
    }

    return false;
}